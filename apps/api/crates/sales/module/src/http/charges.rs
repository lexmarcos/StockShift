//! `/card-charges/*`: charges made in InfinitePay's app. All need
//! `sales.create`, except the public `POST /card-charge-returns`, which
//! InfinitePay's return reaches from a browser with no session.

use axum::extract::State;
use axum::http::StatusCode;
use platform::client_ip::ClientIp;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use sales_domain::ChargeStatus;
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::app::charge_returns::{self, ChargeReturn};
use crate::app::charge_views::{CardCharge, CardChargePage};
use crate::app::charges::{self, NewCharge};
use crate::app::views::PaymentMethodView;
use crate::app::{CreateProof, Outcome, SalesDeps};

#[derive(Debug, Deserialize, ToSchema)]
pub struct CardChargeRequest {
    /// Where it is charged (the web's current store).
    pub store_id: Uuid,
    /// A fresh UUID per charge, reused on retries: the same request again
    /// returns the same charge (200), never a second one.
    pub idempotency_key: Uuid,
    /// debit_card or credit_card.
    #[schema(value_type = PaymentMethodView)]
    pub method: String,
    /// At least 100 per installment.
    pub amount_cents: i64,
    /// 1..12; exactly 1 for debit_card.
    pub installments: i64,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CardChargeListQuery {
    /// Only this store's charges (one the caller can't access lists nothing).
    pub store_id: Uuid,
    /// Must be true: open or approved charges that paid no sale are the only
    /// list.
    pub unused: bool,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

/// What InfinitePay's app added to our page's address. Anything else it
/// sends (handle, user_id, access_id, document…) is refused, not ignored:
/// it must not be sent here. No `Debug`: none of it may reach a log.
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CardChargeReturnRequest {
    /// Its `order_id`: the charge's `order_ref`.
    pub order_ref: String,
    pub nsu: Uuid,
    /// 1..20 letters or digits.
    pub aut: String,
    /// 1..30 letters, digits, spaces, hyphens or underscores; `null` or
    /// absent when it sent none.
    pub card_brand: Option<String>,
}

/// Starts a charge: the web then opens InfinitePay's app with `order_ref`.
#[utoipa::path(post, path = "/card-charges", tag = "sales", request_body = CardChargeRequest,
    responses(
        (status = 201, body = CardCharge, description = "Created, open"),
        (status = 200, body = CardCharge, description = "This idempotency key's charge, as it is now"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails, description = "A store the caller can't access"),
        (status = 409, body = ProblemDetails, description = "The key was used with other content, or by a charge the caller can't see"),
        (status = 422, body = ProblemDetails, description = "Not a card, too many installments, or under 1.00 per installment")))]
pub async fn create_card_charge(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Json(body): Json<CardChargeRequest>,
) -> Result<(StatusCode, Json<CardCharge>), AppError> {
    let input = NewCharge {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        method: &body.method,
        amount_cents: body.amount_cents,
        installments: body.installments,
    };
    Ok(match charges::create_charge(&deps, &proof, input).await? {
        Outcome::Created(charge) => (StatusCode::CREATED, Json(charge)),
        Outcome::Replayed(charge) => (StatusCode::OK, Json(charge)),
    })
}

/// A store's charges that paid no sale and may hold money, newest first, 30
/// per page: `approved` ones, and `open` ones the seller never answered
/// (with `codes` when InfinitePay's app came back).
#[utoipa::path(get, path = "/card-charges", tag = "sales", params(CardChargeListQuery),
    responses(
        (status = 200, body = CardChargePage),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 422, body = ProblemDetails, description = "No store, unused not true, or a bad cursor")))]
pub async fn list_card_charges(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<CardChargeListQuery>,
) -> Result<Json<CardChargePage>, AppError> {
    if !query.unused {
        return Err(AppError::Validation(
            "unused must be true: only charges that paid no sale are listed, got false".to_owned(),
        ));
    }
    let asked = (query.store_id, query.cursor.as_deref());
    Ok(Json(charges::list_unused(&deps, &proof, asked).await?))
}

#[utoipa::path(get, path = "/card-charges/{id}", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = CardCharge),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails)))]
pub async fn show_card_charge(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<CardCharge>, AppError> {
    Ok(Json(charges::show_charge(&deps, &proof, id).await?))
}

/// The seller saw InfinitePay approve it. From open or declined; again
/// changes nothing.
#[utoipa::path(post, path = "/card-charges/{id}/approve", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = CardCharge),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Already refunded")))]
pub async fn approve_card_charge(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<CardCharge>, AppError> {
    let charge = charges::decide_charge(&deps, &proof, id, ChargeStatus::Approved).await?;
    Ok(Json(charge))
}

/// It didn't go through. From open, or from approved (the wrong button)
/// while no sale used it; again changes nothing.
#[utoipa::path(post, path = "/card-charges/{id}/decline", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = CardCharge),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "It paid a sale, or was already refunded")))]
pub async fn decline_card_charge(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<CardCharge>, AppError> {
    let charge = charges::decide_charge(&deps, &proof, id, ChargeStatus::Declined).await?;
    Ok(Json(charge))
}

/// An approved charge no sale used was given back in InfinitePay's app
/// (this only records it). Again changes nothing.
#[utoipa::path(post, path = "/card-charges/{id}/refund", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = CardCharge),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Never approved, or it paid a sale")))]
pub async fn refund_card_charge(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<CardCharge>, AppError> {
    let charge = charges::decide_charge(&deps, &proof, id, ChargeStatus::Refunded).await?;
    Ok(Json(charge))
}

/// Relays the codes InfinitePay's app brought back, from whatever browser
/// it opened. Public. They are kept once, within 24 h of the charge, and
/// change nothing else: the seller still says whether it was approved. The
/// answer never tells whether the reference exists.
#[utoipa::path(post, path = "/card-charge-returns", tag = "sales",
    request_body = CardChargeReturnRequest,
    responses(
        (status = 204, description = "Received; says nothing of the charge"),
        (status = 422, body = ProblemDetails, description = "Malformed, or a field that isn't taken here"),
        (status = 429, body = ProblemDetails, description = "Too many returns from this address; see Retry-After")))]
pub async fn return_card_charge(
    State(deps): State<SalesDeps>,
    ClientIp(ip): ClientIp,
    Json(body): Json<CardChargeReturnRequest>,
) -> Result<StatusCode, AppError> {
    let input = ChargeReturn {
        order_ref: &body.order_ref,
        nsu: body.nsu,
        aut: &body.aut,
        card_brand: body.card_brand.as_deref(),
    };
    charge_returns::record_return(&deps, ip, input).await?;
    Ok(StatusCode::NO_CONTENT)
}
