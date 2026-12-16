//! `/payment-links/*`: charging a customer by an InfinitePay link. All need
//! `sales.create`.

use axum::extract::State;
use axum::http::StatusCode;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::sales::{DiscountRequest, discount};
use crate::app::payment_link_views::{PaymentLink, PaymentLinkAvailability, PaymentLinkPage};
use crate::app::payment_links::{self, NewLink};
use crate::app::views::PaymentMethodView;
use crate::app::{CreateProof, Outcome, SalesDeps, payment_link_decisions, payment_link_read};

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreatePaymentLinkRequest {
    pub store_id: Uuid,
    /// A fresh UUID per link, reused on retries: the same request again
    /// returns the same link (200), never a second one.
    pub idempotency_key: Uuid,
    /// 1..200 codes, bare or `SS1:`-prefixed, each sellable in the store and
    /// in no other waiting link.
    pub unit_codes: Vec<String>,
    pub customer_id: Option<Uuid>,
    pub discount: Option<DiscountRequest>,
    /// Becomes the sale's note. InfinitePay never sees it.
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ConfirmPaymentLinkRequest {
    /// pix or credit_card: what InfinitePay's app shows.
    #[schema(value_type = PaymentMethodView)]
    pub method: String,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PaymentLinkListQuery {
    /// Only this store's links (one the caller can't access lists nothing).
    pub store_id: Uuid,
    /// true = those given up instead (one may still have been paid).
    #[serde(default)]
    pub given_up: bool,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

/// Whether this company can charge by link, and whether InfinitePay confirms
/// the payment by itself.
#[utoipa::path(get, path = "/payment-links/availability", tag = "sales",
    responses(
        (status = 200, body = PaymentLinkAvailability),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create")))]
pub async fn payment_link_availability(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
) -> Json<PaymentLinkAvailability> {
    Json(payment_links::availability(&deps, &proof))
}

/// Makes a link for units in stock in one store, at the store's prices now,
/// and reserves them while it is valid (24 h). InfinitePay failing doesn't
/// undo it: the answer then has `url: null` and `url_problem`.
#[utoipa::path(post, path = "/payment-links", tag = "sales", request_body = CreatePaymentLinkRequest,
    responses(
        (status = 201, body = PaymentLink, description = "Created; see url_problem when url is null"),
        (status = 200, body = PaymentLink, description = "This idempotency key's link, as it is now"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails, description = "Unknown store, unit or customer"),
        (status = 409, body = ProblemDetails, description = "A unit can't be sold (as in POST /sales), is reserved by another link or expires before the link does, the customer is archived, or the key was used with other content"),
        (status = 422, body = ProblemDetails, description = "Bad input, a discount over the subtotal, or a total under 1.00"),
        (status = 503, body = ProblemDetails, description = "payment links are not configured")))]
pub async fn create_payment_link(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Json(body): Json<CreatePaymentLinkRequest>,
) -> Result<(StatusCode, Json<PaymentLink>), AppError> {
    let input = NewLink {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        unit_codes: body.unit_codes.iter().map(String::as_str).collect(),
        customer_id: body.customer_id,
        discount: discount(body.discount)?,
        note: body.note.as_deref(),
    };
    Ok(
        match payment_links::create_link(&deps, &proof, input).await? {
            Outcome::Created(link) => (StatusCode::CREATED, Json(link)),
            Outcome::Replayed(link) => (StatusCode::OK, Json(link)),
        },
    )
}

/// A store's links that still ask for something, newest first, 30 per page:
/// waiting (expired ones too) and paid without a sale. With `given_up=true`,
/// those given up instead: the customer can pay one until its deadline.
#[utoipa::path(get, path = "/payment-links", tag = "sales", params(PaymentLinkListQuery),
    responses(
        (status = 200, body = PaymentLinkPage),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 422, body = ProblemDetails, description = "No store, or a bad cursor")))]
pub async fn list_payment_links(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<PaymentLinkListQuery>,
) -> Result<Json<PaymentLinkPage>, AppError> {
    let asked = (query.store_id, query.given_up, query.cursor.as_deref());
    Ok(Json(
        payment_link_read::list_links(&deps, &proof, asked).await?,
    ))
}

#[utoipa::path(get, path = "/payment-links/{id}", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = PaymentLink),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails)))]
pub async fn show_payment_link(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentLink>, AppError> {
    Ok(Json(payment_link_read::show_link(&deps, &proof, id).await?))
}

/// Asks InfinitePay again for the address of a link that has none. Still
/// none: 200 with `url: null` and `url_problem`.
#[utoipa::path(post, path = "/payment-links/{id}/url", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = PaymentLink),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "It already has one, expired, was given up or was paid"),
        (status = 503, body = ProblemDetails, description = "payment links are not configured")))]
pub async fn retry_payment_link_url(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentLink>, AppError> {
    Ok(Json(payment_links::retry_url(&deps, &proof, id).await?))
}

/// The seller saw the payment in InfinitePay's app. The link makes its sale
/// (`sold`, `sale_id`), or turns `paid` with `unsold` when it can't, or when
/// it had been given up. Again changes nothing.
#[utoipa::path(post, path = "/payment-links/{id}/confirm", tag = "sales",
    params(("id" = Uuid, Path)), request_body = ConfirmPaymentLinkRequest,
    responses(
        (status = 200, body = PaymentLink, description = "sold or paid"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Already refunded"),
        (status = 422, body = ProblemDetails, description = "A method other than pix or credit_card")))]
pub async fn confirm_payment_link(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<ConfirmPaymentLinkRequest>,
) -> Result<Json<PaymentLink>, AppError> {
    let link = payment_link_decisions::confirm_link(&deps, &proof, id, &body.method).await?;
    Ok(Json(link))
}

/// Frees the units of a waiting link. The customer can still pay it until
/// the deadline. Again changes nothing.
#[utoipa::path(post, path = "/payment-links/{id}/give-up", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = PaymentLink),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Already paid, sold or refunded")))]
pub async fn give_up_payment_link(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentLink>, AppError> {
    let link = payment_link_decisions::give_up_link(&deps, &proof, id).await?;
    Ok(Json(link))
}

/// Makes the sale of a paid link now. Still impossible: 200, `paid`, with
/// the reason in `unsold`. Again, once sold, changes nothing.
#[utoipa::path(post, path = "/payment-links/{id}/sell", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = PaymentLink, description = "sold, or still paid"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Never confirmed as paid, or refunded")))]
pub async fn sell_payment_link(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentLink>, AppError> {
    let link = payment_link_decisions::sell_link(&deps, &proof, id).await?;
    Ok(Json(link))
}

/// A paid link's money was given back in InfinitePay's app (this only
/// records it). Again changes nothing.
#[utoipa::path(post, path = "/payment-links/{id}/refund", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = PaymentLink),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Never confirmed as paid, or it made a sale")))]
pub async fn refund_payment_link(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentLink>, AppError> {
    let link = payment_link_decisions::refund_link(&deps, &proof, id).await?;
    Ok(Json(link))
}
