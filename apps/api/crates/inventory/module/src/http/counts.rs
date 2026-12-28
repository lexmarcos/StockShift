//! `/stock/counts*`: stock counts (inventário). Writes need `stock.manage`;
//! a count belongs to its store (the store policy decides who sees it).

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::AuthContext;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::stock::outcome_status;
use crate::app::InventoryDeps;
use crate::app::count_read::CountListQuery;
use crate::app::count_views::{Count, CountMissingView, CountPage, CountProgress, CountStatus};
use crate::app::counts::{self, NewCount};
use crate::app::entries::StockProof;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCountRequest {
    pub store_id: Uuid,
    /// A fresh UUID per count, reused on retries: the same request again
    /// returns the count it made (200), never a second one; another request
    /// with the key is refused (409), naming that count.
    pub idempotency_key: Uuid,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ScanUnitsRequest {
    /// 1..200 codes, bare or `SS1:`-prefixed; a code scanned before is ignored.
    pub unit_codes: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CloseCountRequest {
    /// Expected units not scanned: written off as lost, or kept.
    #[schema(value_type = CountMissingView)]
    pub missing: String,
    /// Move scanned units in stock in another store the caller can access
    /// into this one; units of other stores are only reported.
    pub bring_here: bool,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CountListParams {
    pub store_id: Option<Uuid>,
    pub status: Option<CountStatus>,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

/// Opens a count in a store; one open count per store.
#[utoipa::path(post, path = "/stock/counts", tag = "inventory", request_body = CreateCountRequest,
    responses(
        (status = 201, body = Count, description = "Created"),
        (status = 200, body = Count, description = "This request's count, made before (same idempotency key, same content), as it is now"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 409, body = ProblemDetails, description = "The store already has an open count (names it), is archived, or the idempotency key was used by another request (the detail names the count it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails)))]
pub async fn create_count(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Json(body): Json<CreateCountRequest>,
) -> Result<(StatusCode, Json<Count>), AppError> {
    let input = NewCount {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        note: body.note.as_deref(),
    };
    Ok(outcome_status(
        counts::create_count(&deps, &proof, input).await?,
    ))
}

/// Counts of the caller's stores, newest first, 30 per page.
#[utoipa::path(get, path = "/stock/counts", tag = "inventory", params(CountListParams),
    responses(
        (status = 200, body = CountPage),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn list_counts(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Query(params): Query<CountListParams>,
) -> Result<Json<CountPage>, AppError> {
    let query = CountListQuery {
        store_id: params.store_id,
        status: params.status,
        cursor: params.cursor.as_deref(),
    };
    Ok(Json(counts::list_counts(&deps, &auth, query).await?))
}

/// A count with what is missing and what was scanned but not expected.
/// Open: compared with the store's stock now; closed: as it closed.
#[utoipa::path(get, path = "/stock/counts/{id}", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Count),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn show_count(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Count>, AppError> {
    Ok(Json(counts::show_count(&deps, &auth, id).await?))
}

/// Records scanned units (also units of other stores: they are reported).
#[utoipa::path(post, path = "/stock/counts/{id}/scans", tag = "inventory",
    params(("id" = Uuid, Path)), request_body = ScanUnitsRequest,
    responses(
        (status = 200, body = CountProgress),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown count, or a code the company doesn't have"),
        (status = 409, body = ProblemDetails, description = "The count is closed"),
        (status = 422, body = ProblemDetails, description = "Malformed code or wrong check character")))]
pub async fn scan_units(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<ScanUnitsRequest>,
) -> Result<Json<CountProgress>, AppError> {
    let codes: Vec<&str> = body.unit_codes.iter().map(String::as_str).collect();
    Ok(Json(counts::scan_units(&deps, &proof, id, &codes).await?))
}

/// Closes the count and applies the decision; the count becomes read-only.
#[utoipa::path(post, path = "/stock/counts/{id}/close", tag = "inventory",
    params(("id" = Uuid, Path)), request_body = CloseCountRequest,
    responses(
        (status = 200, body = Count),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Already closed"),
        (status = 422, body = ProblemDetails)))]
pub async fn close_count(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<CloseCountRequest>,
) -> Result<Json<Count>, AppError> {
    let decision = (body.missing.as_str(), body.bring_here);
    Ok(Json(
        counts::close_count(&deps, &proof, id, decision).await?,
    ))
}
