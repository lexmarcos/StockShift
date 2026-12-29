//! `/company/logo`: sent and removed with `settings.manage`; its bytes, by
//! id, for anyone signed in to the company.

use axum::extract::State;
use axum::extract::multipart::{Multipart, MultipartRejection};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use identity_domain::MAX_LOGO_BYTES;
use platform::auth::AuthContext;
use platform::http::{AppError, Json, Path, ProblemDetails};
use platform::upload::read_file_field;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use super::settings::CompanySettingsView;
use crate::app::settings::SettingsProof;
use crate::app::{IdentityDeps, logo};
use crate::infra::logo::StoredLogo;

/// An id names one file forever (another logo gets another id), so browsers
/// may keep it a day; private: only for the company's own sessions.
const LOGO_CACHE_CONTROL: &str = "private, max-age=86400";
const FILE_FIELD: &str = "file";

#[derive(Debug, Serialize, ToSchema)]
#[schema(as = CompanyLogo)]
pub struct CompanyLogoView {
    pub id: Uuid,
    /// `/company/logo/{id}` (the web prefixes its API base).
    pub url: String,
    pub content_type: String,
    pub width: i32,
    pub height: i32,
}

impl From<StoredLogo> for CompanyLogoView {
    fn from(stored: StoredLogo) -> Self {
        Self {
            id: stored.id,
            url: format!("/company/logo/{}", stored.id),
            content_type: stored.content_type,
            width: stored.width,
            height: stored.height,
        }
    }
}

/// `multipart/form-data` with one field, `file`.
#[derive(Debug, ToSchema)]
pub struct CompanyLogoUpload {
    /// JPEG or PNG, at most 2 MB. The type is read from the bytes.
    #[schema(value_type = String, format = Binary)]
    pub file: Vec<u8>,
}

/// Sends the company's logo, replacing the one before. Answers the settings
/// as they are now.
#[utoipa::path(post, path = "/company/logo", tag = "company",
    request_body(content = CompanyLogoUpload, content_type = "multipart/form-data"),
    responses(
        (status = 200, body = CompanySettingsView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing settings.manage"),
        (status = 413, body = ProblemDetails, description = "File larger than 2 MB"),
        (status = 415, body = ProblemDetails, description = "Not a JPEG or PNG"),
        (status = 422, body = ProblemDetails,
            description = "Missing `file` field, an unreadable image header, or a side over 8000 px")))]
pub async fn send_logo(
    proof: SettingsProof,
    State(deps): State<IdentityDeps>,
    multipart: Result<Multipart, MultipartRejection>,
) -> Result<Json<CompanySettingsView>, AppError> {
    let bytes = read_file_field(multipart, FILE_FIELD, MAX_LOGO_BYTES).await?;
    let current = logo::send_logo(&deps, &proof, &bytes).await?;
    Ok(Json(current.into()))
}

/// Removes the company's logo; documents go back to the name alone. Without
/// a logo it is still a 204.
#[utoipa::path(delete, path = "/company/logo", tag = "company",
    responses(
        (status = 204, description = "Removed"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing settings.manage")))]
pub async fn remove_logo(
    proof: SettingsProof,
    State(deps): State<IdentityDeps>,
) -> Result<StatusCode, AppError> {
    logo::remove_logo(&deps, &proof).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The logo's bytes, for sessions of its company; 404 once it was replaced
/// or removed.
#[utoipa::path(get, path = "/company/logo/{id}", tag = "company", params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "The image (image/jpeg or image/png)"),
        (status = 401, body = ProblemDetails),
        (status = 404, body = ProblemDetails)))]
pub async fn logo_file(
    auth: AuthContext,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
) -> Result<Response, AppError> {
    let file = logo::logo_file(&deps, &auth, id).await?;
    let headers = [
        (header::CONTENT_TYPE, file.content_type),
        (header::CACHE_CONTROL, LOGO_CACHE_CONTROL.to_owned()),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
    ];
    Ok((headers, file.bytes).into_response())
}
