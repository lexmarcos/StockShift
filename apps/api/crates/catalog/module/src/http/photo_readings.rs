//! `POST /catalog/photo-readings`: suggestions for the new-product form
//! read from a product photo. Nothing is stored.

use axum::extract::State;
use axum::extract::multipart::{Multipart, MultipartRejection};
use catalog_domain::MAX_PHOTO_BYTES;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::CatalogManage;
use platform::http::{AppError, Json, ProblemDetails};
use platform::upload::read_file_field;
use utoipa::ToSchema;

use crate::app::reading_check::PhotoReading;
use crate::app::{CatalogDeps, photo_readings};

const PHOTO_FIELD: &str = "photo";

/// `multipart/form-data` with one field, `photo`.
#[derive(Debug, ToSchema)]
pub struct PhotoReadingUpload {
    /// JPEG, PNG or WebP, at most 5 MB. The type is read from the bytes.
    #[schema(value_type = String, format = Binary)]
    pub photo: Vec<u8>,
}

/// Reads a product photo with a vision model and suggests the form's
/// fields (each checked against the catalog's rules; any may be empty).
/// At most 60 readings per company per hour.
#[utoipa::path(post, path = "/catalog/photo-readings", tag = "catalog",
    request_body(content = PhotoReadingUpload, content_type = "multipart/form-data"),
    responses(
        (status = 200, body = PhotoReading),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing catalog.manage"),
        (status = 413, body = ProblemDetails, description = "File larger than 5 MB"),
        (status = 415, body = ProblemDetails, description = "Not a JPEG, PNG or WebP"),
        (status = 422, body = ProblemDetails, description = "Missing `photo` field, or an unreadable image header"),
        (status = 429, body = ProblemDetails, description = "Too many readings this hour; see Retry-After"),
        (status = 502, body = ProblemDetails, description = "The model failed, refused or timed out"),
        (status = 503, body = ProblemDetails, description = "Photo reading is not configured (detail: \"photo reading is not configured\")")))]
pub async fn read_photo(
    proof: Authorized<CatalogManage>,
    State(deps): State<CatalogDeps>,
    multipart: Result<Multipart, MultipartRejection>,
) -> Result<Json<PhotoReading>, AppError> {
    let bytes = read_file_field(multipart, PHOTO_FIELD, MAX_PHOTO_BYTES).await?;
    Ok(Json(
        photo_readings::read_photo(&deps, &proof, bytes).await?,
    ))
}
