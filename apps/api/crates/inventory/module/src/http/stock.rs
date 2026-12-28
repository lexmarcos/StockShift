//! `/stock/*`: entries, unit lookup, write-offs and stock views. Writes
//! need `stock.manage`; reads a session. Everything is limited to the
//! caller's stores by the database.

use axum::extract::State;
use axum::http::StatusCode;
use inventory_domain::RawEntryItem;
use platform::auth::AuthContext;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::app::entries::{NewEntry, Outcome, StockProof};
use crate::app::stock::OverviewQuery;
use crate::app::views::{
    Entry, EntryKind, EntryPage, LastCost, OverviewPage, ProductStock, UnitDetail, VariantStock,
    WriteOff, WriteOffReason,
};
use crate::app::write_offs::NewWriteOff;
use crate::app::{
    InventoryDeps, entries, last_costs, prices, product_stock, stock, units, write_offs,
};

#[derive(Debug, Deserialize, ToSchema)]
pub struct EntryItemRequest {
    pub variant_id: Uuid,
    /// Manufacturer lot code, if the product has one.
    pub lot_code: Option<String>,
    #[schema(value_type = Option<String>, format = Date, example = "2027-03-31")]
    pub expires_on: Option<String>,
    /// 1..500 units of this line, each gets its own code.
    pub quantity: i64,
    /// What one unit cost (>= 0).
    pub unit_cost_cents: i64,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateEntryRequest {
    pub store_id: Uuid,
    /// A fresh UUID per entry, reused on retries: the same request again
    /// returns the entry it made (200), never a second one; another request
    /// with the key is refused (409), naming that entry.
    pub idempotency_key: Uuid,
    /// `purchase` (an order received, the default) or `opening` (stock the
    /// company already had).
    #[schema(value_type = Option<EntryKind>)]
    pub kind: Option<String>,
    pub note: Option<String>,
    /// 1..100 lines.
    pub items: Vec<EntryItemRequest>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EntryListQuery {
    /// Only this store's entries.
    pub store_id: Option<Uuid>,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct OverviewQueryParams {
    pub store_id: Option<Uuid>,
    /// Product name, variant label or barcode.
    pub search: Option<String>,
    /// Only variants with units in stock expiring within N days (0..3650,
    /// expired included), soonest first.
    pub expiring_within_days: Option<i32>,
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ProductStockQuery {
    /// Comma-separated product ids (1..100).
    pub product_ids: String,
    /// Only this store's units (the web app's current store). A store the
    /// caller can't access counts nothing (zeros), never a 404: the store
    /// policy hides its units like any other.
    pub store_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct LastCostQuery {
    /// Comma-separated variant ids (1..200).
    pub variant_ids: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateWriteOffRequest {
    /// A fresh UUID per write-off, reused on retries: the same request again
    /// returns the write-off it made (200), never a second one; another request
    /// with the key is refused (409), naming that write-off.
    pub idempotency_key: Uuid,
    pub store_id: Uuid,
    /// 1..200 codes, bare or `SS1:`-prefixed.
    pub unit_codes: Vec<String>,
    #[schema(value_type = WriteOffReason)]
    pub reason: String,
    /// Required when the reason is `other`.
    pub note: Option<String>,
}

pub(super) fn outcome_status<T>(outcome: Outcome<T>) -> (StatusCode, Json<T>) {
    match outcome {
        Outcome::Created(value) => (StatusCode::CREATED, Json(value)),
        Outcome::Replayed(value) => (StatusCode::OK, Json(value)),
    }
}

/// Receives an order (or stock the company already had) into a store: one
/// unit, with its own code, per item.
#[utoipa::path(post, path = "/stock/entries", tag = "inventory", request_body = CreateEntryRequest,
    responses(
        (status = 201, body = Entry, description = "Created"),
        (status = 200, body = Entry, description = "This request's entry, made before (same idempotency key, same content)"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown store or variant"),
        (status = 409, body = ProblemDetails, description = "Store archived, or the idempotency key was used by another request (the detail names the entry it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails)))]
pub async fn create_entry(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Json(body): Json<CreateEntryRequest>,
) -> Result<(StatusCode, Json<Entry>), AppError> {
    let items = body
        .items
        .iter()
        .map(|item| RawEntryItem {
            variant_id: item.variant_id,
            lot_code: item.lot_code.as_deref(),
            expires_on: item.expires_on.as_deref(),
            quantity: item.quantity,
            unit_cost_cents: item.unit_cost_cents,
        })
        .collect();
    let input = NewEntry {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        kind: body.kind.as_deref(),
        note: body.note.as_deref(),
        items,
    };
    Ok(outcome_status(
        entries::create_entry(&deps, &proof, input).await?,
    ))
}

/// Entries in the caller's stores, newest first, 30 per page.
#[utoipa::path(get, path = "/stock/entries", tag = "inventory", params(EntryListQuery),
    responses(
        (status = 200, body = EntryPage),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn list_entries(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Query(query): Query<EntryListQuery>,
) -> Result<Json<EntryPage>, AppError> {
    let page = entries::list_entries(&deps, &auth, query.store_id, query.cursor.as_deref()).await?;
    Ok(Json(page))
}

/// An entry with its unit codes (for reprinting labels).
#[utoipa::path(get, path = "/stock/entries/{id}", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Entry),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn show_entry(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Entry>, AppError> {
    Ok(Json(entries::show_entry(&deps, &auth, id).await?))
}

/// A unit by its printed code, bare (`7K3QX9M`) or as scanned
/// (`SS1:7K3QX9M`). Codes: 7 symbols of `23456789ABCDEFGHJKMNPQRSTUVWXYZ`,
/// the last a check symbol (the weighted sum of all 7 symbol indexes,
/// weights 1..7, is a multiple of 31).
#[utoipa::path(get, path = "/stock/units/{code}", tag = "inventory",
    params(("code" = String, Path, example = "SS1:7K3QX9M")),
    responses(
        (status = 200, body = UnitDetail),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown code, or a unit in another store"),
        (status = 422, body = ProblemDetails, description = "Malformed code or wrong check character")))]
pub async fn lookup_unit(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Path(code): Path<String>,
) -> Result<Json<UnitDetail>, AppError> {
    Ok(Json(units::lookup_unit(&deps, &auth, &code).await?))
}

/// Takes units out of stock (damaged, expired, gift, …).
#[utoipa::path(post, path = "/stock/write-offs", tag = "inventory", request_body = CreateWriteOffRequest,
    responses(
        (status = 201, body = WriteOff, description = "Created"),
        (status = 200, body = WriteOff, description = "This request's write-off, made before (same idempotency key, same content)"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown store or unit code"),
        (status = 409, body = ProblemDetails, description = "A unit isn't in stock in that store (names it and why), or the idempotency key was used by another request (the detail names the write-off it made, if the caller can see it)"),
        (status = 422, body = ProblemDetails)))]
pub async fn create_write_off(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Json(body): Json<CreateWriteOffRequest>,
) -> Result<(StatusCode, Json<WriteOff>), AppError> {
    let input = NewWriteOff {
        store_id: body.store_id,
        idempotency_key: body.idempotency_key,
        unit_codes: body.unit_codes.iter().map(String::as_str).collect(),
        reason: &body.reason,
        note: body.note.as_deref(),
    };
    Ok(outcome_status(
        write_offs::create_write_off(&deps, &proof, input).await?,
    ))
}

/// One variant across the caller's stores: price, stock and lots per store.
#[utoipa::path(get, path = "/stock/variants/{id}", tag = "inventory", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = VariantStock),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn variant_stock(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<VariantStock>, AppError> {
    Ok(Json(stock::variant_stock(&deps, &auth, id).await?))
}

/// Variants in stock in the caller's stores (or `store_id`), by product
/// name, or by expiry with `expiring_within_days`; 30 per page.
#[utoipa::path(get, path = "/stock/overview", tag = "inventory", params(OverviewQueryParams),
    responses(
        (status = 200, body = OverviewPage),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn overview(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Query(query): Query<OverviewQueryParams>,
) -> Result<Json<OverviewPage>, AppError> {
    let query = OverviewQuery {
        store_id: query.store_id,
        search: query.search.as_deref(),
        expiring_within_days: query.expiring_within_days,
        cursor: query.cursor.as_deref(),
    };
    Ok(Json(stock::overview(&deps, &auth, query).await?))
}

/// Units in stock and lots per product in the caller's stores (or only in
/// `store_id`), for a page of the product list: one entry per requested
/// product of the company (in the order asked, zeros included); unknown ids
/// are absent.
#[utoipa::path(get, path = "/stock/products", tag = "inventory", params(ProductStockQuery),
    responses(
        (status = 200, body = Vec<ProductStock>),
        (status = 401, body = ProblemDetails),
        (status = 422, body = ProblemDetails, description = "Malformed id, or more than 100")))]
pub async fn product_stock(
    auth: AuthContext,
    State(deps): State<InventoryDeps>,
    Query(query): Query<ProductStockQuery>,
) -> Result<Json<Vec<ProductStock>>, AppError> {
    let ids = product_stock::parse_product_ids(&query.product_ids)?;
    Ok(Json(
        product_stock::product_stock(&deps, &auth, &ids, query.store_id).await?,
    ))
}

/// The newest unit cost any entry of the company recorded for each variant
/// (every store, whatever the caller can access), to prefill the next
/// entry's lines: in the order asked, variants never received absent;
/// `unit_cost_cents` is null without `costs.view`.
#[utoipa::path(get, path = "/stock/last-costs", tag = "inventory", params(LastCostQuery),
    responses(
        (status = 200, body = Vec<LastCost>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing stock.manage"),
        (status = 422, body = ProblemDetails, description = "Malformed id, or more than 200")))]
pub async fn last_costs(
    proof: StockProof,
    State(deps): State<InventoryDeps>,
    Query(query): Query<LastCostQuery>,
) -> Result<Json<Vec<LastCost>>, AppError> {
    let ids = prices::parse_variant_ids(&query.variant_ids)?;
    Ok(Json(last_costs::last_costs(&deps, &proof, &ids).await?))
}
