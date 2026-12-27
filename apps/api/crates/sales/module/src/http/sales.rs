//! `/sales/*`: the selling screen's unit lookup, making, reading and
//! cancelling sales. Making needs `sales.create`, cancelling `sales.cancel`,
//! reading either. Everything is limited to the caller's stores by the
//! database; costs and profit are `null` without `costs.view`.

use axum::extract::State;
use axum::http::StatusCode;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use sales_domain::{Discount, RawPayment, RawTerms};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::app::cancel::{self, Cancel};
use crate::app::sale_read::{self, SaleQuery};
use crate::app::selling::{self, NewSale};
use crate::app::views::{PaymentMethodView, Sale, SalePage, SaleStatusView, UnitForSale};
use crate::app::{CancelProof, CreateProof, Outcome, ReadProof, SalesDeps, scan};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UnitForSaleQuery {
    /// The store selling (the web's current store).
    pub store_id: Uuid,
    /// The day the sale was made, when typing it in late (like
    /// `CreateSaleRequest.sold_on`): expiry is judged on it. Absent = today.
    #[param(value_type = Option<String>, format = Date, example = "2026-12-20")]
    pub sold_on: Option<String>,
}

/// The discount on the total: cents, or a percent (0..100, at most 2
/// decimals) resolved to cents rounding half up.
#[derive(Debug, Clone, Copy, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DiscountRequest {
    Cents(i64),
    Percent(f64),
}

/// How a fiado amount is split: `count` monthly installments (1..12) from
/// `first_due_on` (the sale's date up to a year later); the next ones fall
/// on the same day of the following months, or the month's last day when
/// shorter. Equal amounts, the leftover cents on the last.
#[derive(Debug, Deserialize, ToSchema)]
pub struct InstallmentsRequest {
    pub count: i64,
    #[schema(format = Date, example = "2027-01-10")]
    pub first_due_on: String,
}

/// A payment or a refund: method and amount (> 0). A fiado payment
/// carries its `installments` (and needs the sale's customer); no other
/// row does. A card payment may name the approved charge it was made with
/// in InfinitePay's app (`charge_id`): same store, method and amount; a
/// credit card payment without one says its `card_installments`.
#[derive(Debug, Deserialize, ToSchema)]
pub struct MoneyRowRequest {
    #[schema(value_type = PaymentMethodView)]
    pub method: String,
    pub amount_cents: i64,
    pub installments: Option<InstallmentsRequest>,
    /// Card payments only, each charge once, ever; absent = another card
    /// machine.
    pub charge_id: Option<Uuid>,
    /// Required on a `credit_card` payment without `charge_id` (made on
    /// another card machine): 1..12, 1 = paid at once. Refused on any other
    /// row, refunds included.
    pub card_installments: Option<i64>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateSaleRequest {
    pub store_id: Uuid,
    /// A fresh UUID per sale, reused on retries: the same request again
    /// returns the sale it made (200), never a second one; another request
    /// with the key is refused (409), naming that sale.
    pub idempotency_key: Uuid,
    /// 1..200 codes, bare or `SS1:`-prefixed, each in stock in the store.
    pub unit_codes: Vec<String>,
    pub customer_id: Option<Uuid>,
    pub discount: Option<DiscountRequest>,
    /// 0..10 rows summing exactly to the total the server computes (none
    /// only for a total of 0); at most one `fiado` row, with its
    /// `installments` and a `customer_id` on the sale.
    pub payments: Vec<MoneyRowRequest>,
    pub note: Option<String>,
    /// The day the sale was made, when typing it in late: up to 60 days
    /// back, never in the future (America/Fortaleza). Absent = today.
    #[schema(format = Date, example = "2026-12-20")]
    pub sold_on: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CancelSaleRequest {
    /// 0..10 rows (cash, pix, debit_card, credit_card) summing exactly to
    /// what was received.
    pub refunds: Vec<MoneyRowRequest>,
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SaleListQuery {
    /// Only this store's sales (one the caller can't access lists nothing).
    pub store_id: Option<Uuid>,
    pub customer_id: Option<Uuid>,
    pub status: Option<SaleStatusView>,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

fn raw_rows(rows: &[MoneyRowRequest]) -> Vec<RawPayment<'_>> {
    rows.iter()
        .map(|row| RawPayment {
            method: &row.method,
            amount_cents: row.amount_cents,
            installments: row.installments.as_ref().map(|terms| RawTerms {
                count: terms.count,
                first_due_on: &terms.first_due_on,
            }),
            charge: row.charge_id,
            card_installments: row.card_installments,
        })
        .collect()
}

pub(super) fn discount(request: Option<DiscountRequest>) -> Result<Discount, AppError> {
    let discount = match request {
        None => Ok(Discount::None),
        Some(DiscountRequest::Cents(cents)) => Discount::cents(cents),
        Some(DiscountRequest::Percent(percent)) => Discount::percent(percent),
    };
    discount.map_err(|rule| AppError::Validation(rule.to_string()))
}

/// A scanned unit as the selling screen shows it: product, variant, brand,
/// photo, lot, expiry, the store's price, and whether it can be sold here.
#[utoipa::path(get, path = "/sales/units/{code}", tag = "sales",
    params(("code" = String, Path, description = "Bare or `SS1:`-prefixed"), UnitForSaleQuery),
    responses(
        (status = 200, body = UnitForSale),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails, description = "Unknown or invisible unit or store"),
        (status = 422, body = ProblemDetails, description = "Malformed code, or sold_on out of range")))]
pub async fn unit_for_sale(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(code): Path<String>,
    Query(query): Query<UnitForSaleQuery>,
) -> Result<Json<UnitForSale>, AppError> {
    Ok(Json(
        scan::unit_for_sale(
            &deps,
            &proof,
            query.store_id,
            &code,
            query.sold_on.as_deref(),
        )
        .await?,
    ))
}

/// Sells units in stock in one store. The server prices them (the store's
/// effective price now), applies the discount and checks the payments; a
/// fiado payment becomes the customer's installments.
#[utoipa::path(post, path = "/sales", tag = "sales", request_body = CreateSaleRequest,
    responses(
        (status = 201, body = Sale, description = "Created"),
        (status = 200, body = Sale, description = "This request's sale, made before (same idempotency key, same content), as it is now"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails, description = "Unknown store, unit, customer or card charge"),
        (status = 409, body = ProblemDetails, description = "A unit can't be sold (already sold, written off, in another store, in transit, expired, reserved by a payment link), the customer is archived, a card charge isn't approved or already paid a sale, or the idempotency key was used by another request (the detail names the sale it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails, description = "Bad input, a discount over the subtotal, payments not summing to the total, a card charge of another method or amount, a sold_on in the future or over 60 days back, or fiado without a customer, with bad installments or a first due date out of range")))]
pub async fn create_sale(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Json(body): Json<CreateSaleRequest>,
) -> Result<(StatusCode, Json<Sale>), AppError> {
    let input = NewSale {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        unit_codes: body.unit_codes.iter().map(String::as_str).collect(),
        customer_id: body.customer_id,
        discount: discount(body.discount)?,
        payments: raw_rows(&body.payments),
        note: body.note.as_deref(),
        sold_on: body.sold_on.as_deref(),
    };
    Ok(match selling::create_sale(&deps, &proof, input).await? {
        Outcome::Created(sale) => (StatusCode::CREATED, Json(sale)),
        Outcome::Replayed(sale) => (StatusCode::OK, Json(sale)),
    })
}

/// Sales of the caller's stores, the latest `sold_on` first (then the last
/// recorded), 30 per page.
#[utoipa::path(get, path = "/sales", tag = "sales", params(SaleListQuery),
    responses(
        (status = 200, body = SalePage),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs sales.create or sales.cancel"),
        (status = 422, body = ProblemDetails)))]
pub async fn list_sales(
    proof: ReadProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<SaleListQuery>,
) -> Result<Json<SalePage>, AppError> {
    let query = SaleQuery {
        store: query.store_id,
        customer: query.customer_id,
        status: query.status.map(Into::into),
        cursor: query.cursor.as_deref(),
    };
    Ok(Json(sale_read::list_sales(&deps, &proof, query).await?))
}

#[utoipa::path(get, path = "/sales/{id}", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Sale),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs sales.create or sales.cancel"),
        (status = 404, body = ProblemDetails)))]
pub async fn show_sale(
    proof: ReadProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Sale>, AppError> {
    Ok(Json(sale_read::show_sale(&deps, &proof, id).await?))
}

/// Cancels the whole sale: its units go back in stock in its store, its
/// installments are voided and the money received is refunded (the refunds
/// must sum to it: payments but fiado, plus what customers paid of its
/// installments).
#[utoipa::path(post, path = "/sales/{id}/cancel", tag = "sales", params(("id" = Uuid, Path)),
    request_body = CancelSaleRequest,
    responses(
        (status = 200, body = Sale),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.cancel"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Already cancelled, or the store is archived"),
        (status = 422, body = ProblemDetails, description = "Refunds not summing to what was received, or fiado")))]
pub async fn cancel_sale(
    proof: CancelProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<CancelSaleRequest>,
) -> Result<Json<Sale>, AppError> {
    let input = Cancel {
        refunds: raw_rows(&body.refunds),
        reason: body.reason.as_deref(),
    };
    Ok(Json(cancel::cancel_sale(&deps, &proof, id, input).await?))
}
