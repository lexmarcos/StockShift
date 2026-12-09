//! `/catalog/photos/*` and `/catalog/products/{id}/photos*`.

use axum::extract::State;
use axum::extract::multipart::{Field, Multipart, MultipartError, MultipartRejection};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use catalog_domain::MAX_PHOTO_BYTES;
use platform::auth::AuthContext;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::CatalogManage;
use platform::http::{AppError, Json, Path, ProblemDetails};
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::app::error::CatalogError;
use crate::app::views::PhotoView;
use crate::app::{CatalogDeps, photos};

type Proof = Authorized<CatalogManage>;

/// Photos are immutable (a new photo gets a new id), so browsers may keep
/// them a day; private: they're only for the owning company's sessions.
const PHOTO_CACHE_CONTROL: &str = "private, max-age=86400";
const FILE_FIELD: &str = "file";

/// `multipart/form-data` with one field, `file`.
#[derive(Debug, ToSchema)]
pub struct PhotoUpload {
    /// JPEG, PNG or WebP, at most 5 MB. The type is read from the bytes.
    #[schema(value_type = String, format = Binary)]
    pub file: Vec<u8>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct PhotoOrderRequest {
    /// Every photo of the product, once each; the first becomes the cover.
    pub photo_ids: Vec<Uuid>,
}

/// Uploads a product photo (max 8 per product).
#[utoipa::path(post, path = "/catalog/products/{id}/photos", tag = "catalog", params(("id" = Uuid, Path)),
    request_body(content = PhotoUpload, content_type = "multipart/form-data"),
    responses(
        (status = 201, body = PhotoView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "The product already has 8 photos"),
        (status = 413, body = ProblemDetails, description = "File larger than 5 MB"),
        (status = 422, body = ProblemDetails, description = "Missing `file` field, or not a JPEG/PNG/WebP")))]
pub async fn upload_photo(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    multipart: Result<Multipart, MultipartRejection>,
) -> Result<(StatusCode, Json<PhotoView>), AppError> {
    let mut multipart = multipart.map_err(|rejection| {
        AppError::Validation(format!(
            "expected multipart/form-data: {}",
            rejection.body_text()
        ))
    })?;
    let bytes = read_file_field(&mut multipart).await?;
    let photo = photos::upload_photo(&deps, &proof, id, &bytes).await?;
    Ok((StatusCode::CREATED, Json(photo)))
}

/// The `file` field's bytes, refusing more than 5 MiB without buffering more.
async fn read_file_field(multipart: &mut Multipart) -> Result<Vec<u8>, CatalogError> {
    while let Some(field) = multipart.next_field().await.map_err(upload_error)? {
        if field.name() == Some(FILE_FIELD) {
            return read_limited(field).await;
        }
    }
    Err(CatalogError::Upload(format!(
        "multipart field `{FILE_FIELD}` is missing"
    )))
}

async fn read_limited(mut field: Field<'_>) -> Result<Vec<u8>, CatalogError> {
    let mut bytes = Vec::new();
    while let Some(chunk) = field.chunk().await.map_err(upload_error)? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > MAX_PHOTO_BYTES {
            return Err(too_large());
        }
    }
    Ok(bytes)
}

fn too_large() -> CatalogError {
    CatalogError::FileTooLarge(format!("expected at most {MAX_PHOTO_BYTES} bytes (5 MB)"))
}

/// The route's body limit surfaces as a 413 multipart error.
fn upload_error(error: MultipartError) -> CatalogError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return too_large();
    }
    CatalogError::Upload(format!("malformed multipart body: {}", error.body_text()))
}

/// The photo's bytes, for sessions of the owning company (404 otherwise).
#[utoipa::path(get, path = "/catalog/photos/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "The image (image/jpeg, image/png or image/webp)"),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn photo_file(
    auth: AuthContext,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<Response, AppError> {
    let file = photos::photo_file(&deps, &auth, id).await?;
    let headers = [
        (header::CONTENT_TYPE, file.content_type),
        (header::CACHE_CONTROL, PHOTO_CACHE_CONTROL.to_owned()),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
    ];
    Ok((headers, file.bytes).into_response())
}

#[utoipa::path(delete, path = "/catalog/photos/{id}", tag = "catalog", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails)))]
pub async fn delete_photo(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    photos::delete_photo(&deps, &proof, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Sets the photos' display order; the first is the cover.
#[utoipa::path(patch, path = "/catalog/products/{id}/photos/order", tag = "catalog",
    params(("id" = Uuid, Path)), request_body = PhotoOrderRequest,
    responses(
        (status = 200, body = Vec<PhotoView>),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 404, body = ProblemDetails),
        (status = 422, body = ProblemDetails, description = "photo_ids is not exactly the product's photos")))]
pub async fn reorder_photos(
    proof: Proof,
    State(deps): State<CatalogDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<PhotoOrderRequest>,
) -> Result<Json<Vec<PhotoView>>, AppError> {
    Ok(Json(
        photos::reorder_photos(&deps, &proof, id, &body.photo_ids).await?,
    ))
}
