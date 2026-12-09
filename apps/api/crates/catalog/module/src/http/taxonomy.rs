//! `/catalog/brands`, `/catalog/categories`, `/catalog/tags`.

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::AuthContext;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::CatalogManage;
use platform::http::{AppError, Json, Path, ProblemDetails};
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::app::categories::NewCategory;
use crate::app::views::{BrandView, CategoryNode, TagView};
use crate::app::{CatalogDeps, brands, categories, tags};

type Proof = Authorized<CatalogManage>;

#[derive(Debug, Deserialize, ToSchema)]
pub struct NameRequest {
    pub name: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCategoryRequest {
    pub name: String,
    /// A top-level category; omit for a top-level one.
    pub parent_id: Option<Uuid>,
}

/// The company's brands, sorted by name.
#[utoipa::path(get, path = "/catalog/brands", tag = "catalog",
    responses((status = 200, body = Vec<BrandView>), (status = 401, body = ProblemDetails)))]
pub async fn list_brands(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
) -> Result<Json<Vec<BrandView>>, AppError> {
    Ok(Json(brands::list_brands(&deps, &auth).await?))
}

#[utoipa::path(post, path = "/catalog/brands", tag = "catalog", request_body = NameRequest,
    responses(
        (status = 201, body = BrandView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 409, body = ProblemDetails, description = "Name already used (ignoring case)"),
        (status = 422, body = ProblemDetails)))]
pub async fn create_brand(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Json(body): Json<NameRequest>,
) -> Result<(StatusCode, Json<BrandView>), AppError> {
    let brand = brands::create_brand(&deps, &proof, &body.name).await?;
    Ok((StatusCode::CREATED, Json(brand)))
}

/// Adds Avon, Natura, O Boticário and Eudora where missing (idempotent);
/// returns every brand.
#[utoipa::path(post, path = "/catalog/brands/suggested", tag = "catalog",
    responses(
        (status = 200, body = Vec<BrandView>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage")))]
pub async fn add_suggested_brands(
    proof: Proof,
    State(deps): State<CatalogDeps>,
) -> Result<Json<Vec<BrandView>>, AppError> {
    Ok(Json(brands::add_suggested_brands(&deps, &proof).await?))
}

#[utoipa::path(patch, path = "/catalog/brands/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    request_body = NameRequest,
    responses(
        (status = 200, body = BrandView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Name already used"),
        (status = 422, body = ProblemDetails)))]
pub async fn rename_brand(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<NameRequest>,
) -> Result<Json<BrandView>, AppError> {
    Ok(Json(
        brands::rename_brand(&deps, &proof, id, &body.name).await?,
    ))
}

#[utoipa::path(delete, path = "/catalog/brands/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Used by a product (archived included)")))]
pub async fn delete_brand(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    brands::delete_brand(&deps, &proof, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The category tree: top-level categories with their subcategories, both
/// sorted by name.
#[utoipa::path(get, path = "/catalog/categories", tag = "catalog",
    responses((status = 200, body = Vec<CategoryNode>), (status = 401, body = ProblemDetails)))]
pub async fn list_categories(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
) -> Result<Json<Vec<CategoryNode>>, AppError> {
    Ok(Json(categories::list_categories(&deps, &auth).await?))
}

#[utoipa::path(post, path = "/catalog/categories", tag = "catalog", request_body = CreateCategoryRequest,
    responses(
        (status = 201, body = CategoryNode),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails, description = "Unknown parent_id"),
        (status = 409, body = ProblemDetails, description = "Name already used among its siblings"),
        (status = 422, body = ProblemDetails, description = "Invalid name, or the parent is a subcategory")))]
pub async fn create_category(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Json(body): Json<CreateCategoryRequest>,
) -> Result<(StatusCode, Json<CategoryNode>), AppError> {
    let input = NewCategory {
        name: body.name,
        parent_id: body.parent_id,
    };
    let node = categories::create_category(&deps, &proof, input).await?;
    Ok((StatusCode::CREATED, Json(node)))
}

/// Adds the suggested categories where missing (idempotent): Perfumes and
/// Hidratantes (each with Masculino and Feminino), Maquiagem, Cabelos,
/// Sabonetes, Infantil. Returns the whole tree.
#[utoipa::path(post, path = "/catalog/categories/suggested", tag = "catalog",
    responses(
        (status = 200, body = Vec<CategoryNode>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage")))]
pub async fn add_suggested_categories(
    proof: Proof,
    State(deps): State<CatalogDeps>,
) -> Result<Json<Vec<CategoryNode>>, AppError> {
    Ok(Json(
        categories::add_suggested_categories(&deps, &proof).await?,
    ))
}

/// Renames a category (moving between parents is not supported).
#[utoipa::path(patch, path = "/catalog/categories/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    request_body = NameRequest,
    responses(
        (status = 200, body = CategoryNode),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Name already used among its siblings"),
        (status = 422, body = ProblemDetails)))]
pub async fn rename_category(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<NameRequest>,
) -> Result<Json<CategoryNode>, AppError> {
    Ok(Json(
        categories::rename_category(&deps, &proof, id, &body.name).await?,
    ))
}

#[utoipa::path(delete, path = "/catalog/categories/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Has products or subcategories")))]
pub async fn delete_category(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    categories::delete_category(&deps, &proof, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Tags ("características"), sorted by name. Created by product writes.
#[utoipa::path(get, path = "/catalog/tags", tag = "catalog",
    responses((status = 200, body = Vec<TagView>), (status = 401, body = ProblemDetails)))]
pub async fn list_tags(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
) -> Result<Json<Vec<TagView>>, AppError> {
    Ok(Json(tags::list_tags(&deps, &auth).await?))
}

#[utoipa::path(delete, path = "/catalog/tags/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Used by a product")))]
pub async fn delete_tag(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    tags::delete_tag(&deps, &proof, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
