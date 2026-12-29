//! Files sent as `multipart/form-data`, for every module that takes one.
//! The route sets its own `DefaultBodyLimit`, just above the file's limit.

use axum::extract::multipart::{Multipart, MultipartError, MultipartRejection};
use axum::http::StatusCode;

use crate::http::AppError;

const MIB: usize = 1024 * 1024;

/// Room for the multipart framing around the file in a route's body limit.
pub const MULTIPART_FRAMING: usize = 64 * 1024;

/// The bytes of multipart field `name`. The route's body limit bounds what
/// can be buffered (over it: a 413 naming `max_bytes`); the exact size rule
/// is the use case's. A missing field or a malformed body is a 422.
///
/// ```ignore
/// let bytes = read_file_field(multipart, "file", MAX_PHOTO_BYTES).await?;
/// ```
pub async fn read_file_field(
    multipart: Result<Multipart, MultipartRejection>,
    name: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, AppError> {
    let mut multipart = multipart.map_err(|rejection| {
        AppError::Validation(format!(
            "expected multipart/form-data: {}",
            rejection.body_text()
        ))
    })?;
    let failed = |error| upload_error(&error, max_bytes);
    while let Some(field) = multipart.next_field().await.map_err(failed)? {
        if field.name() == Some(name) {
            let bytes = field.bytes().await.map_err(failed)?;
            return Ok(bytes.to_vec());
        }
    }
    Err(AppError::Validation(format!(
        "multipart field `{name}` is missing"
    )))
}

/// The route's body limit surfaces as a 413 multipart error.
fn upload_error(error: &MultipartError, max_bytes: usize) -> AppError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return AppError::PayloadTooLarge(format!(
            "file too large: expected at most {max_bytes} bytes ({} MB)",
            max_bytes / MIB
        ));
    }
    AppError::Validation(format!("malformed multipart body: {}", error.body_text()))
}
