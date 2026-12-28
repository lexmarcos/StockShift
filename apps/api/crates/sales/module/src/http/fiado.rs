//! Fiado routes: a customer's account, recording what a customer pays, and
//! the customers with installments past due. Recording needs
//! `sales.create`; reading `sales.create` or `sales.cancel`. Everything is
//! limited to the caller's stores by the database.

use axum::extract::State;
use axum::http::StatusCode;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::app::accounts;
use crate::app::fiado_views::{CustomerAccount, LatePage, ReceivedPayment};
use crate::app::receiving::{self, NewCustomerPayment};
use crate::app::views::PaymentMethodView;
use crate::app::{CreateProof, Outcome, ReadProof, SalesDeps};

#[derive(Debug, Deserialize, ToSchema)]
pub struct CustomerPaymentRequest {
    /// Where the money is received: the web's current store (one the
    /// caller accesses).
    pub store_id: Uuid,
    /// A fresh UUID per payment, reused on retries: the same request again
    /// returns the same receipt (200), never a second payment; another
    /// request with the key is refused (409), naming that payment.
    pub idempotency_key: Uuid,
    /// cash, pix, debit_card or credit_card.
    #[schema(value_type = PaymentMethodView)]
    pub method: String,
    /// > 0, at most what the customer owes in the caller's stores.
    pub amount_cents: i64,
    /// Required with `credit_card`: 1..12, 1 = paid at once. Refused with
    /// any other method.
    pub card_installments: Option<i64>,
    pub note: Option<String>,
    /// The day it was received, when typing it in late: up to 60 days back,
    /// never in the future (America/Fortaleza). Absent = today. It settles
    /// only sales made until then, and old debts whose `as_of` is until then.
    #[schema(format = Date, example = "2026-12-20")]
    pub received_on: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct LateQuery {
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

/// The customer's fiado in the caller's stores: balance, what is late, what
/// they owed before the app, every installment with its state, and the
/// payments with what they settled.
#[utoipa::path(get, path = "/customers/{id}/account", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = CustomerAccount),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs sales.create or sales.cancel"),
        (status = 404, body = ProblemDetails)))]
pub async fn customer_account(
    proof: ReadProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<CustomerAccount>, AppError> {
    Ok(Json(accounts::show_account(&deps, &proof, id).await?))
}

/// Records what the customer paid. It settles, in the caller's stores, their
/// old debts first (the older `as_of`, then the id), then their open
/// installments, oldest due date first (then the older sale, then the
/// installment number), the last one partially when short.
#[utoipa::path(post, path = "/customers/{id}/payments", tag = "sales",
    params(("id" = Uuid, Path)), request_body = CustomerPaymentRequest,
    responses(
        (status = 201, body = ReceivedPayment, description = "Received"),
        (status = 200, body = ReceivedPayment, description = "This request's payment, received before (same idempotency key, same content)"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails, description = "Unknown customer, or a store the caller can't access"),
        (status = 409, body = ProblemDetails, description = "The idempotency key was used by another request (the detail names the payment it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails, description = "Bad input, a received_on in the future or over 60 days back, or more than the customer owes, or owed on that day (names both)")))]
pub async fn receive_payment(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<CustomerPaymentRequest>,
) -> Result<(StatusCode, Json<ReceivedPayment>), AppError> {
    let input = NewCustomerPayment {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        method: &body.method,
        amount_cents: body.amount_cents,
        card_installments: body.card_installments,
        note: body.note.as_deref(),
        received_on: body.received_on.as_deref(),
    };
    Ok(
        match receiving::receive_payment(&deps, &proof, id, input).await? {
            Outcome::Created(receipt) => (StatusCode::CREATED, Json(receipt)),
            Outcome::Replayed(receipt) => (StatusCode::OK, Json(receipt)),
        },
    )
}

/// Customers with installments or old debts past due in the caller's stores,
/// the longest overdue first, 30 per page.
#[utoipa::path(get, path = "/receivables/late", tag = "sales", params(LateQuery),
    responses(
        (status = 200, body = LatePage),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs sales.create or sales.cancel"),
        (status = 422, body = ProblemDetails)))]
pub async fn late_receivables(
    proof: ReadProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<LateQuery>,
) -> Result<Json<LatePage>, AppError> {
    Ok(Json(
        accounts::list_late(&deps, &proof, query.cursor.as_deref()).await?,
    ))
}
