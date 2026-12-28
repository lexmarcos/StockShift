//! `/stock/transfers*`: transfers between stores, confirmed on arrival.
//! Writes need `stock.manage`; the store policies decide which side may do
//! what (origin sends, destination receives and completes).

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::AuthContext;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::stock::outcome_status;
use crate::app::InventoryDeps;
use crate::app::entries::StockProof;
use crate::app::transfer_read::TransferListQuery;
use crate::app::transfer_views::{Transfer, TransferMissingView, TransferPage, TransferStatus};
use crate::app::transfers::{self, NewTransferInput};
use crate::app::views::StoreRef;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateTransferRequest {
    /// A fresh UUID per transfer, reused on retries: the same request again
    /// returns the transfer it made (200), never a second one; another request
    /// with the key is refused (409), naming that transfer.
    pub idempotency_key: Uuid,
    /// A store the caller can access; every unit must be in stock there.
    pub from_store_id: Uuid,
    /// Any active store of the company (see `/stock/transfer-destinations`).
    pub to_store_id: Uuid,
    /// 1..200 codes, bare or `SS1:`-prefixed.
    pub unit_codes: Vec<String>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ReceiveUnitsRequest {
    /// 1..200 codes of this transfer; codes already received are ignored.
    pub unit_codes: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CompleteTransferRequest {
    /// What happens to units still in transit: back in stock at the origin
    /// (`return`) or written off there as lost (`lost`). May be omitted
    /// when nothing is left in transit.
    #[schema(value_type = Option<TransferMissingView>)]
    pub missing: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TransferListParams {
    /// Transfers from or to this store (one the caller can access).
    pub store_id: Option<Uuid>,
    pub status: Option<TransferStatus>,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

/// Sends units from a store to another: they leave stock (in transit)
/// until the destination receives them.
#[utoipa::path(post, path = "/stock/transfers", tag = "inventory",
    request_body = CreateTransferRequest,
    responses(
        (status = 201, body = Transfer, description = "Created"),
        (status = 200, body = Transfer, description = "This request's transfer, made before (same idempotency key, same content), as it is now"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown origin (or one the caller can't access), destination or unit code"),
        (status = 409, body = ProblemDetails, description = "A unit isn't in stock at the origin (names it and why), a store is archived, or the idempotency key was used by another request (the detail names the transfer it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails, description = "Same store on both sides, bad codes")))]
pub async fn create_transfer(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Json(body): Json<CreateTransferRequest>,
) -> Result<(StatusCode, Json<Transfer>), AppError> {
    let input = NewTransferInput {
        idempotency_key: body.idempotency_key,
        from_store_id: body.from_store_id,
        to_store_id: body.to_store_id,
        unit_codes: body.unit_codes.iter().map(String::as_str).collect(),
        note: body.note.as_deref(),
    };
    Ok(outcome_status(
        transfers::create_transfer(&deps, &proof, input).await?,
    ))
}

/// Transfers from or to the caller's stores, newest first, 30 per page.
#[utoipa::path(get, path = "/stock/transfers", tag = "inventory", params(TransferListParams),
    responses(
        (status = 200, body = TransferPage),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn list_transfers(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Query(params): Query<TransferListParams>,
) -> Result<Json<TransferPage>, AppError> {
    let query = TransferListQuery {
        store_id: params.store_id,
        status: params.status,
        cursor: params.cursor.as_deref(),
    };
    Ok(Json(transfers::list_transfers(&deps, &auth, query).await?))
}

/// A transfer with every unit and where it stands.
#[utoipa::path(get, path = "/stock/transfers/{id}", tag = "inventory",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Transfer),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown, or neither side is the caller's")))]
pub async fn show_transfer(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Transfer>, AppError> {
    Ok(Json(transfers::show_transfer(&deps, &auth, id).await?))
}

/// Confirms units arrived at the destination: they enter stock there.
#[utoipa::path(post, path = "/stock/transfers/{id}/receive", tag = "inventory",
    params(("id" = Uuid, Path)), request_body = ReceiveUnitsRequest,
    responses(
        (status = 200, body = Transfer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage, or the caller isn't at the destination"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Transfer completed, a code not in this transfer (names it), or the destination archived"),
        (status = 422, body = ProblemDetails)))]
pub async fn receive_units(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<ReceiveUnitsRequest>,
) -> Result<Json<Transfer>, AppError> {
    let codes: Vec<&str> = body.unit_codes.iter().map(String::as_str).collect();
    Ok(Json(
        transfers::receive_units(&deps, &proof, id, &codes).await?,
    ))
}

/// Closes the transfer, settling what never arrived.
#[utoipa::path(post, path = "/stock/transfers/{id}/complete", tag = "inventory",
    params(("id" = Uuid, Path)), request_body = CompleteTransferRequest,
    responses(
        (status = 200, body = Transfer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage, or the caller isn't at the destination"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Already completed, or the origin archived"),
        (status = 422, body = ProblemDetails, description = "Units still in transit and no `missing`, or an unknown value")))]
pub async fn complete_transfer(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<CompleteTransferRequest>,
) -> Result<Json<Transfer>, AppError> {
    let missing = body.missing.as_deref();
    Ok(Json(
        transfers::complete_transfer(&deps, &proof, id, missing).await?,
    ))
}

/// Every active store of the company, by name: where a transfer may go,
/// including stores the caller can't access.
#[utoipa::path(get, path = "/stock/transfer-destinations", tag = "inventory",
    responses((status = 200, body = Vec<StoreRef>), (status = 401, body = ProblemDetails)))]
pub async fn transfer_destinations(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
) -> Result<Json<Vec<StoreRef>>, AppError> {
    Ok(Json(transfers::destinations(&deps, &auth).await?))
}
