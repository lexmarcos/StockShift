use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

/// Errors every module maps into (via `From<ModuleError>` with an exhaustive
/// match). Rendered as RFC 9457 `application/problem+json`.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{resource} {id} not found")]
    NotFound { resource: &'static str, id: String },
    #[error("{0}")]
    Validation(String),
    #[error("{0}")]
    Conflict(String),
    #[error("authentication required")]
    Unauthorized,
    #[error("missing permission {0}")]
    Forbidden(&'static str),
    #[error("internal error: {0}")]
    Internal(String),
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct ProblemDetails {
    pub title: String,
    pub status: u16,
    pub detail: String,
}

impl AppError {
    fn status(&self) -> StatusCode {
        match self {
            Self::NotFound { .. } => StatusCode::NOT_FOUND,
            Self::Validation(_) => StatusCode::UNPROCESSABLE_ENTITY,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    // Internal details go to the log, never to the client.
    fn public_detail(&self) -> String {
        match self {
            Self::Internal(_) => "unexpected error".to_owned(),
            other => other.to_string(),
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = self.status();
        if let Self::Internal(cause) = &self {
            tracing::error!(%cause, "internal error");
        }
        let body = ProblemDetails {
            title: status.canonical_reason().unwrap_or("error").to_owned(),
            status: status.as_u16(),
            detail: self.public_detail(),
        };
        let json = serde_json::to_vec(&body).unwrap_or_default();
        (
            status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            json,
        )
            .into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_errors_hide_their_cause() {
        let error = AppError::Internal("db password wrong".into());
        assert_eq!(error.public_detail(), "unexpected error");
    }

    #[test]
    fn not_found_maps_to_404_with_offending_id() {
        let error = AppError::NotFound {
            resource: "product",
            id: "42".into(),
        };
        assert_eq!(error.status(), StatusCode::NOT_FOUND);
        assert_eq!(error.public_detail(), "product 42 not found");
    }
}

/// Origins allowed to make state-changing requests with the session cookie.
#[derive(Debug, Clone, Default)]
pub struct AllowedOrigins(std::sync::Arc<[String]>);

impl AllowedOrigins {
    pub fn new(origins: impl IntoIterator<Item = String>) -> Self {
        Self(origins.into_iter().collect())
    }

    fn allows(&self, origin: &str) -> bool {
        self.0.iter().any(|allowed| allowed == origin)
    }
}

/// CSRF guard for every write (anything but GET/HEAD/OPTIONS). Browsers send
/// `Origin` on cross-site writes, so a foreign `Origin` is rejected; without
/// `Origin`, `Sec-Fetch-Site: cross-site` is rejected too. Clients that send
/// neither (curl, other services) can't carry a victim's cookie anyway.
///
/// ```ignore
/// router.layer(axum::middleware::from_fn_with_state(origins, reject_cross_origin_writes))
/// ```
pub async fn reject_cross_origin_writes(
    axum::extract::State(allowed): axum::extract::State<AllowedOrigins>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Result<Response, AppError> {
    if request.method().is_safe() || is_same_origin_write(&allowed, request.headers()) {
        return Ok(next.run(request).await);
    }
    Err(AppError::Forbidden("cross-origin write"))
}

fn is_same_origin_write(allowed: &AllowedOrigins, headers: &axum::http::HeaderMap) -> bool {
    if let Some(origin) = headers.get(header::ORIGIN) {
        return origin.to_str().is_ok_and(|origin| allowed.allows(origin));
    }
    let fetch_site = headers
        .get("sec-fetch-site")
        .and_then(|site| site.to_str().ok());
    fetch_site != Some("cross-site")
}
