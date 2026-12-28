//! Old debt routes: what a customer already owed on a paper card before the
//! app. Both need `sales.cancel`, since they create or forgive debts; they
//! are read in the customer's account (`GET /customers/{id}/account`).

use axum::extract::State;
use axum::http::StatusCode;
use platform::http::{AppError, Json, Path, ProblemDetails};
use sales_domain::{RawOldDebt, RawOldDebtLine};
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::app::old_debt_views::{OldDebtLineKindView, OldDebtView};
use crate::app::old_debts::{self, NewOldDebt};
use crate::app::{CancelProof, Outcome, SalesDeps};

/// One line of the paper card.
#[derive(Debug, Deserialize, ToSchema)]
pub struct OldDebtLineRequest {
    /// purchase or payment.
    #[schema(value_type = OldDebtLineKindView)]
    pub kind: String,
    /// > 0; the kind says whether the debt grew or shrank.
    pub amount_cents: i64,
    /// From 2000-01-01 to `as_of`; absent when the card doesn't say.
    #[schema(format = Date, example = "2026-03-10")]
    pub happened_on: Option<String>,
    /// One line, up to 200 characters.
    pub description: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct OldDebtRequest {
    /// The store it is owed in (one the caller accesses).
    pub store_id: Uuid,
    /// A fresh UUID per card, reused on retries: the same request again
    /// returns the old debt it made (200), never a second one; another
    /// request with the key is refused (409), naming that old debt.
    pub idempotency_key: Uuid,
    /// >= 0: owed before the card's first line.
    pub opening_cents: i64,
    /// > 0: the balance on `as_of`. Must be opening + purchases - payments.
    pub amount_cents: i64,
    /// The day the balance is true: from 2000-01-01 to today
    /// (America/Fortaleza).
    #[schema(format = Date, example = "2026-12-20")]
    pub as_of: String,
    /// The agreed deadline, from 2000-01-01 (it may be past) to 5 years from
    /// today; absent = none, never late.
    #[schema(format = Date, example = "2027-01-31")]
    pub due_on: Option<String>,
    pub note: Option<String>,
    /// The card's history, in its order: 0..300 lines.
    pub lines: Vec<OldDebtLineRequest>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct VoidOldDebtRequest {
    pub reason: Option<String>,
}

/// Records what the customer already owed on a paper card. Nothing is sold;
/// their next payments settle it before any installment.
#[utoipa::path(post, path = "/customers/{id}/old-debts", tag = "sales",
    params(("id" = Uuid, Path)), request_body = OldDebtRequest,
    responses(
        (status = 201, body = OldDebtView, description = "Recorded"),
        (status = 200, body = OldDebtView, description = "This request's old debt, recorded before (same idempotency key, same content), as it is now"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.cancel"),
        (status = 404, body = ProblemDetails, description = "Unknown customer, or a store the caller can't access"),
        (status = 409, body = ProblemDetails, description = "The customer already has a live old debt in this store or is archived, or the idempotency key was used by another request (the detail names the old debt it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails, description = "Bad input, a date out of range, or a balance that isn't opening + purchases - payments (names both)")))]
pub async fn record_old_debt(
    proof: CancelProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<OldDebtRequest>,
) -> Result<(StatusCode, Json<OldDebtView>), AppError> {
    let input = NewOldDebt {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        card: raw_card(&body),
    };
    Ok(
        match old_debts::record_old_debt(&deps, &proof, id, input).await? {
            Outcome::Created(debt) => (StatusCode::CREATED, Json(debt)),
            Outcome::Replayed(debt) => (StatusCode::OK, Json(debt)),
        },
    )
}

fn raw_card(body: &OldDebtRequest) -> RawOldDebt<'_> {
    RawOldDebt {
        opening_cents: body.opening_cents,
        amount_cents: body.amount_cents,
        as_of: &body.as_of,
        due_on: body.due_on.as_deref(),
        note: body.note.as_deref(),
        lines: body
            .lines
            .iter()
            .map(|line| RawOldDebtLine {
                kind: &line.kind,
                amount_cents: line.amount_cents,
                happened_on: line.happened_on.as_deref(),
                description: line.description.as_deref(),
            })
            .collect(),
    }
}

/// Voids an old debt typed in by mistake, while no payment settled any of
/// it. It stays in the account, `voided`; another can then be recorded.
#[utoipa::path(post, path = "/customers/{id}/old-debts/{old_debt_id}/void", tag = "sales",
    params(("id" = Uuid, Path), ("old_debt_id" = Uuid, Path)), request_body = VoidOldDebtRequest,
    responses(
        (status = 200, body = OldDebtView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.cancel"),
        (status = 404, body = ProblemDetails, description = "Not an old debt of this customer in the caller's stores"),
        (status = 409, body = ProblemDetails, description = "Already voided, or payments settled part of it"),
        (status = 422, body = ProblemDetails)))]
pub async fn void_old_debt(
    proof: CancelProof,
    State(deps): State<SalesDeps>,
    Path((id, old_debt_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<VoidOldDebtRequest>,
) -> Result<Json<OldDebtView>, AppError> {
    let reason = body.reason.as_deref();
    Ok(Json(
        old_debts::void_old_debt(&deps, &proof, (id, old_debt_id), reason).await?,
    ))
}
