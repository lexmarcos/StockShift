//! `/catalog/products`, `/catalog/variants`, `/catalog/barcodes`.

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::AuthContext;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::CatalogManage;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::nullable;
use crate::app::products::{NewProduct, ProductPatch};
use crate::app::search::ProductQuery;
use crate::app::variants::{VariantInput, VariantPatch};
use crate::app::views::{
    BarcodeMatch, NetContentView, PriceChangeView, ProductPage, ProductSummary, ProductView,
    VariantView,
};
use crate::app::{CatalogDeps, products, search, variants};

type Proof = Authorized<CatalogManage>;

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ProductListQuery {
    /// Product name or variant label (ignoring case and accents), or an exact barcode.
    pub search: Option<String>,
    pub brand_id: Option<Uuid>,
    /// A top-level category includes its subcategories.
    pub category_id: Option<Uuid>,
    /// Tag name, ignoring case.
    pub tag: Option<String>,
    /// `true` lists only archived products; default `false` (only active ones).
    #[serde(default)]
    pub archived: bool,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
    /// 1 to 100, default 30.
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ProductsNamedQuery {
    /// The whole product name, ignoring case and accents.
    pub name: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct NewVariantRequest {
    /// "100 ml", "M", "Vermelho". Optional only while the product has one variant.
    pub label: Option<String>,
    /// As printed on the package ("100 ml", "3,5 g"); `null` when unknown.
    pub net_content: Option<NetContentView>,
    pub sale_price_cents: i64,
    /// GTIN-8/12/13/14 with a valid check digit.
    #[serde(default)]
    pub barcodes: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateProductRequest {
    pub name: String,
    pub description: Option<String>,
    pub brand_id: Option<Uuid>,
    pub category_id: Option<Uuid>,
    /// Tag names; trimmed, deduplicated ignoring case, created when new.
    #[serde(default)]
    pub tags: Vec<String>,
    /// At least one.
    pub variants: Vec<NewVariantRequest>,
}

/// Absent fields are kept; `null` clears the nullable ones.
#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateProductRequest {
    pub name: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub description: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub brand_id: Option<Option<Uuid>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub category_id: Option<Option<Uuid>>,
    /// Replaces the product's tags.
    pub tags: Option<Vec<String>>,
}

/// Absent fields are kept; `null` clears label and net content.
#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateVariantRequest {
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub label: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<NetContentView>)]
    pub net_content: Option<Option<NetContentView>>,
    pub sale_price_cents: Option<i64>,
    /// Replaces the variant's barcodes.
    pub barcodes: Option<Vec<String>>,
}

impl From<NewVariantRequest> for VariantInput {
    fn from(body: NewVariantRequest) -> Self {
        Self {
            label: body.label,
            net_content: body.net_content,
            sale_price_cents: body.sale_price_cents,
            barcodes: body.barcodes,
        }
    }
}

/// Products sorted by name (ignoring case and accents), one page at a time.
#[utoipa::path(get, path = "/catalog/products", tag = "catalog", params(ProductListQuery),
    responses(
        (status = 200, body = ProductPage),
        (status = 401, body = ProblemDetails),
        (status = 422, body = ProblemDetails, description = "Bad limit, cursor or filter")))]
pub async fn list_products(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
    Query(query): Query<ProductListQuery>,
) -> Result<Json<ProductPage>, AppError> {
    let query = ProductQuery {
        search: query.search,
        brand_id: query.brand_id,
        category_id: query.category_id,
        tag: query.tag,
        archived: query.archived,
        cursor: query.cursor,
        limit: query.limit,
    };
    Ok(Json(search::list_products(&deps, &auth, query).await?))
}

/// Products with exactly this name, archived included, active first: what the
/// product form warns about before a second one is made (names may repeat).
#[utoipa::path(get, path = "/catalog/products-named", tag = "catalog", params(ProductsNamedQuery),
    responses(
        (status = 200, body = Vec<ProductSummary>),
        (status = 401, body = ProblemDetails),
        (status = 422, body = ProblemDetails, description = "Missing, blank or too long name")))]
pub async fn list_products_named(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
    Query(query): Query<ProductsNamedQuery>,
) -> Result<Json<Vec<ProductSummary>>, AppError> {
    let products = search::products_named(&deps, &auth, &query.name).await?;
    Ok(Json(products))
}

/// Creates a product with its variants (at least one).
#[utoipa::path(post, path = "/catalog/products", tag = "catalog", request_body = CreateProductRequest,
    responses(
        (status = 201, body = ProductView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown brand_id or category_id"),
        (status = 409, body = ProblemDetails, description = "A barcode already belongs to another product"),
        (status = 422, body = ProblemDetails, description = "Invalid field, barcode, or variant labels")))]
pub async fn create_product(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Json(body): Json<CreateProductRequest>,
) -> Result<(StatusCode, Json<ProductView>), AppError> {
    let input = NewProduct {
        name: body.name,
        description: body.description,
        brand_id: body.brand_id,
        category_id: body.category_id,
        tags: body.tags,
        variants: body.variants.into_iter().map(VariantInput::from).collect(),
    };
    let product = products::create_product(&deps, &proof, input).await?;
    Ok((StatusCode::CREATED, Json(product)))
}

#[utoipa::path(get, path = "/catalog/products/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = ProductView),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn show_product(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<ProductView>, AppError> {
    Ok(Json(products::show_product(&deps, &auth, id).await?))
}

#[utoipa::path(patch, path = "/catalog/products/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    request_body = UpdateProductRequest,
    responses(
        (status = 200, body = ProductView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown product, brand_id or category_id"),
        (status = 422, body = ProblemDetails)))]
pub async fn update_product(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateProductRequest>,
) -> Result<Json<ProductView>, AppError> {
    let patch = ProductPatch {
        name: body.name,
        description: body.description,
        brand_id: body.brand_id,
        category_id: body.category_id,
        tags: body.tags,
    };
    Ok(Json(
        products::update_product(&deps, &proof, id, patch).await?,
    ))
}

#[utoipa::path(post, path = "/catalog/products/{id}/archive", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = ProductView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn archive_product(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<ProductView>, AppError> {
    Ok(Json(
        products::set_product_archived(&deps, &proof, id, true).await?,
    ))
}

#[utoipa::path(post, path = "/catalog/products/{id}/unarchive", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = ProductView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn unarchive_product(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<ProductView>, AppError> {
    Ok(Json(
        products::set_product_archived(&deps, &proof, id, false).await?,
    ))
}

/// Adds a variant. A product whose only variant has no label must label it
/// first (PATCH /catalog/variants/{id}): with 2+ variants every one needs one.
#[utoipa::path(post, path = "/catalog/products/{id}/variants", tag = "catalog", params(("id" = Uuid, Path)),
    request_body = NewVariantRequest,
    responses(
        (status = 201, body = VariantView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Label or barcode already used"),
        (status = 422, body = ProblemDetails, description = "Invalid field, or a variant without a label")))]
pub async fn add_variant(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<NewVariantRequest>,
) -> Result<(StatusCode, Json<VariantView>), AppError> {
    let variant = variants::add_variant(&deps, &proof, id, body.into()).await?;
    Ok((StatusCode::CREATED, Json(variant)))
}

/// Changes a variant; a new sale price is recorded in its price history.
#[utoipa::path(patch, path = "/catalog/variants/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    request_body = UpdateVariantRequest,
    responses(
        (status = 200, body = VariantView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Label or barcode already used"),
        (status = 422, body = ProblemDetails)))]
pub async fn update_variant(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateVariantRequest>,
) -> Result<Json<VariantView>, AppError> {
    let patch = VariantPatch {
        label: body.label,
        net_content: body.net_content,
        sale_price_cents: body.sale_price_cents,
        barcodes: body.barcodes,
    };
    Ok(Json(
        variants::update_variant(&deps, &proof, id, patch).await?,
    ))
}

#[utoipa::path(post, path = "/catalog/variants/{id}/archive", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = VariantView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "The product's last active variant")))]
pub async fn archive_variant(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<VariantView>, AppError> {
    Ok(Json(
        variants::set_variant_archived(&deps, &proof, id, true).await?,
    ))
}

#[utoipa::path(post, path = "/catalog/variants/{id}/unarchive", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = VariantView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Its label is used by an active variant"),
        (status = 422, body = ProblemDetails, description = "It has no label and the product would have 2+ active variants")))]
pub async fn unarchive_variant(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<VariantView>, AppError> {
    Ok(Json(
        variants::set_variant_archived(&deps, &proof, id, false).await?,
    ))
}

/// Every sale price the variant has had, newest first.
#[utoipa::path(get, path = "/catalog/variants/{id}/prices", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Vec<PriceChangeView>),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn price_history(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<PriceChangeView>>, AppError> {
    Ok(Json(variants::price_history(&deps, &auth, id).await?))
}

/// The product and variant a scanned barcode belongs to.
#[utoipa::path(get, path = "/catalog/barcodes/{code}", tag = "catalog", params(("code" = String, Path)),
    responses(
        (status = 200, body = BarcodeMatch),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails, description = "No variant has this barcode"),
        (status = 422, body = ProblemDetails, description = "Not a valid GTIN")))]
pub async fn lookup_barcode(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
    Path(code): Path<String>,
) -> Result<Json<BarcodeMatch>, AppError> {
    Ok(Json(search::lookup_barcode(&deps, &auth, &code).await?))
}
