//! `/stores/*` and `/users/{id}/stores`. Store scope is the database's: a
//! store the caller can't access answers 404.

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::AuthContext;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::app::stores::{MembersReadProof, StoresProof};
use crate::app::views::{Store, StoreMember, StorePrice};
use crate::app::{InventoryDeps, prices, stores};

#[derive(Debug, Deserialize, ToSchema)]
pub struct StoreNameRequest {
    pub name: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct MembersRequest {
    /// The complete member list (replaces it). Owners need no membership:
    /// they access every store.
    pub user_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct StorePriceRequest {
    pub sale_price_cents: i64,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PriceQuery {
    /// Comma-separated variant ids (1..200).
    pub variant_ids: String,
}

/// Stores the caller can access (owners: all), sorted by name.
#[utoipa::path(get, path = "/stores", tag = "inventory",
    responses((status = 200, body = Vec<Store>), (status = 401, body = ProblemDetails)))]
pub async fn list_stores(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
) -> Result<Json<Vec<Store>>, AppError> {
    Ok(Json(stores::list_stores(&deps, &auth).await?))
}

/// Creates a store; a creator who isn't an owner becomes its member.
#[utoipa::path(post, path = "/stores", tag = "inventory", request_body = StoreNameRequest,
    responses(
        (status = 201, body = Store),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage"),
        (status = 409, body = ProblemDetails, description = "Name already used (ignoring case)"),
        (status = 422, body = ProblemDetails)))]
pub async fn create_store(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Json(body): Json<StoreNameRequest>,
) -> Result<(StatusCode, Json<Store>), AppError> {
    let store = stores::create_store(&deps, &proof, &body.name).await?;
    Ok((StatusCode::CREATED, Json(store)))
}

#[utoipa::path(patch, path = "/stores/{id}", tag = "inventory", params(("id" = Uuid, Path)),
    request_body = StoreNameRequest,
    responses(
        (status = 200, body = Store),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Name already used"),
        (status = 422, body = ProblemDetails)))]
pub async fn rename_store(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<StoreNameRequest>,
) -> Result<Json<Store>, AppError> {
    Ok(Json(
        stores::rename_store(&deps, &proof, id, &body.name).await?,
    ))
}

#[utoipa::path(post, path = "/stores/{id}/archive", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Store),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "The store still has units in stock")))]
pub async fn archive_store(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Store>, AppError> {
    Ok(Json(stores::set_archived(&deps, &proof, id, true).await?))
}

#[utoipa::path(post, path = "/stores/{id}/unarchive", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Store),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn unarchive_store(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Store>, AppError> {
    Ok(Json(stores::set_archived(&deps, &proof, id, false).await?))
}

/// The store's members (owners are implicit and not listed).
#[utoipa::path(get, path = "/stores/{id}/members", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Vec<StoreMember>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs stores.manage or users.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn list_members(
    proof: MembersReadProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<StoreMember>>, AppError> {
    Ok(Json(stores::members(&deps, &proof, id).await?))
}

/// Replaces the member list. Adding or removing someone who outranks the
/// caller is refused (403), as for any other change to a user.
#[utoipa::path(put, path = "/stores/{id}/members", tag = "inventory", params(("id" = Uuid, Path)),
    request_body = MembersRequest,
    responses(
        (status = 200, body = Vec<StoreMember>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage, or a user outranks the caller"),
        (status = 404, body = ProblemDetails, description = "Unknown store or user"),
        (status = 422, body = ProblemDetails)))]
pub async fn replace_members(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<MembersRequest>,
) -> Result<Json<Vec<StoreMember>>, AppError> {
    Ok(Json(
        stores::replace_members(&deps, &proof, id, &body.user_ids).await?,
    ))
}

/// The stores a user may access, among the caller's (for the user screen).
#[utoipa::path(get, path = "/users/{id}/stores", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Vec<Store>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs stores.manage or users.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn user_stores(
    proof: MembersReadProof,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Store>>, AppError> {
    Ok(Json(stores::stores_of_user(&deps, &proof, id).await?))
}

/// Effective prices in the store: its override, else the catalog price.
#[utoipa::path(get, path = "/stores/{id}/prices", tag = "inventory",
    params(("id" = Uuid, Path), PriceQuery),
    responses(
        (status = 200, body = Vec<StorePrice>),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown store or variant"),
        (status = 422, body = ProblemDetails)))]
pub async fn list_prices(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
    Query(query): Query<PriceQuery>,
) -> Result<Json<Vec<StorePrice>>, AppError> {
    let ids = prices::parse_variant_ids(&query.variant_ids)?;
    Ok(Json(
        prices::effective_prices(&deps, &auth, id, &ids).await?,
    ))
}

/// Sets the store's price for a variant (recorded in the price history).
#[utoipa::path(put, path = "/stores/{id}/prices/{variant_id}", tag = "inventory",
    params(("id" = Uuid, Path), ("variant_id" = Uuid, Path)), request_body = StorePriceRequest,
    responses(
        (status = 200, body = StorePrice),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage"),
        (status = 404, body = ProblemDetails),
        (status = 422, body = ProblemDetails)))]
pub async fn set_price(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Path((id, variant)): Path<(Uuid, Uuid)>,
    Json(body): Json<StorePriceRequest>,
) -> Result<Json<StorePrice>, AppError> {
    let price = prices::set_price(&deps, &proof, id, variant, body.sale_price_cents).await?;
    Ok(Json(price))
}

/// Back to the catalog price (idempotent).
#[utoipa::path(delete, path = "/stores/{id}/prices/{variant_id}", tag = "inventory",
    params(("id" = Uuid, Path), ("variant_id" = Uuid, Path)),
    responses(
        (status = 204, description = "The store uses the catalog price"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stores.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn remove_price(
    proof: StoresProof,
    State(deps): State<InventoryDeps>,
    Path((id, variant)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    prices::remove_price(&deps, &proof, id, variant).await?;
    Ok(StatusCode::NO_CONTENT)
}
