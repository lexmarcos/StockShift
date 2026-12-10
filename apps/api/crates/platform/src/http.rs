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
    /// Login failure. One message for every cause, so responses don't reveal
    /// whether the email exists, the account is disabled or the password is wrong.
    #[error("invalid email or password")]
    InvalidCredentials,
    #[error("missing permission {0}")]
    MissingPermission(&'static str),
    #[error("missing permission: needs {0} or {1}")]
    MissingAnyPermission(&'static str, &'static str),
    /// The caller has the permission for the route but not for this target
    /// (e.g. granting a role carrying permissions they don't hold).
    #[error("{0}")]
    Refused(String),
    #[error("{0}")]
    Forbidden(&'static str),
    #[error("too many attempts, retry in {retry_after_secs} s")]
    TooManyRequests { retry_after_secs: u64 },
    #[error("{0}")]
    ServiceUnavailable(&'static str),
    /// A service we depend on failed or timed out. The cause goes to the
    /// log; the client gets a fixed message.
    #[error("upstream service failed: {0}")]
    BadGateway(String),
    #[error("{0}")]
    UnsupportedMediaType(&'static str),
    /// An upload over its route's size limit.
    #[error("{0}")]
    PayloadTooLarge(String),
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
            Self::Unauthorized | Self::InvalidCredentials => StatusCode::UNAUTHORIZED,
            Self::MissingPermission(_)
            | Self::MissingAnyPermission(..)
            | Self::Forbidden(_)
            | Self::Refused(_) => StatusCode::FORBIDDEN,
            Self::TooManyRequests { .. } => StatusCode::TOO_MANY_REQUESTS,
            Self::ServiceUnavailable(_) => StatusCode::SERVICE_UNAVAILABLE,
            Self::BadGateway(_) => StatusCode::BAD_GATEWAY,
            Self::UnsupportedMediaType(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::PayloadTooLarge(_) => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    // Internal details go to the log, never to the client.
    fn public_detail(&self) -> String {
        match self {
            Self::Internal(_) => "unexpected error".to_owned(),
            Self::BadGateway(_) => "an upstream service failed; try again".to_owned(),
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
        if let Self::BadGateway(cause) = &self {
            tracing::warn!(%cause, "upstream service failed");
        }
        let body = ProblemDetails {
            title: status.canonical_reason().unwrap_or("error").to_owned(),
            status: status.as_u16(),
            detail: self.public_detail(),
        };
        let json = serde_json::to_vec(&body).unwrap_or_default();
        let mut response = (
            status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            json,
        )
            .into_response();
        if let Self::TooManyRequests { retry_after_secs } = self {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, retry_after_secs.into());
        }
        response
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
    fn upstream_failures_hide_their_cause() {
        let error = AppError::BadGateway("HTTP 401: Incorrect API key sk-…".into());
        assert_eq!(error.status(), StatusCode::BAD_GATEWAY);
        assert_eq!(
            error.public_detail(),
            "an upstream service failed; try again"
        );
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

/// JSON request body and response. Use this, never `axum::Json` (banned by
/// clippy.toml): a bad body becomes `application/problem+json` like every
/// other error, and its message names the field but never echoes the value,
/// which could be a password.
///
/// ```ignore
/// async fn create(Json(body): Json<CreateRequest>) -> Result<Json<CreateResponse>, AppError>
/// ```
#[derive(Debug, Clone, Copy, Default)]
pub struct Json<T>(pub T);

impl<T, S> axum::extract::FromRequest<S> for Json<T>
where
    T: serde::de::DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(request: axum::extract::Request, state: &S) -> Result<Self, AppError> {
        if !has_json_content_type(request.headers()) {
            return Err(AppError::UnsupportedMediaType(
                "expected Content-Type: application/json",
            ));
        }
        let bytes = axum::body::Bytes::from_request(request, state)
            .await
            .map_err(|rejection| {
                AppError::Validation(format!("could not read the request body: {rejection}"))
            })?;
        let mut deserializer = serde_json::Deserializer::from_slice(&bytes);
        let value = serde_path_to_error::deserialize(&mut deserializer).map_err(body_error)?;
        deserializer.end().map_err(|_| {
            AppError::Validation("unexpected content after the JSON body".to_owned())
        })?;
        Ok(Self(value))
    }
}

impl<T: Serialize> IntoResponse for Json<T> {
    fn into_response(self) -> Response {
        axum::Json(self.0).into_response()
    }
}

fn has_json_content_type(headers: &axum::http::HeaderMap) -> bool {
    let Some(value) = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    let mime = value
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    mime == "application/json" || mime.ends_with("+json")
}

/// serde_json messages can quote the offending value ("invalid type: string
/// \"hunter2\""), so only the field path and missing-field names get through.
fn body_error(error: serde_path_to_error::Error<serde_json::Error>) -> AppError {
    use serde_json::error::Category;
    let path = error.path().to_string();
    let inner = error.into_inner();
    let message = match inner.classify() {
        Category::Syntax | Category::Eof => "malformed JSON body".to_owned(),
        Category::Io => "could not read the request body".to_owned(),
        Category::Data => {
            let text = inner.to_string();
            let missing = text
                .starts_with("missing field `")
                .then(|| text.split(" at line").next().unwrap_or_default().to_owned());
            match missing {
                Some(missing) if path == "." => missing,
                Some(missing) => format!("{path}: {missing}"),
                None if path == "." => "JSON body has the wrong shape".to_owned(),
                None => format!("field `{path}` has the wrong type or value"),
            }
        }
    };
    AppError::Validation(message)
}

/// Path parameters. Use this, never `axum::extract::Path`: a malformed value
/// (an id that isn't a UUID) becomes a 422 problem+json like every other
/// error, instead of axum's plain-text 400.
///
/// ```ignore
/// async fn show(proof: Authorized<..>, Path(id): Path<Uuid>) -> Result<Json<UserView>, AppError>
/// ```
#[derive(Debug, Clone, Copy)]
pub struct Path<T>(pub T);

impl<T, S> axum::extract::FromRequestParts<S> for Path<T>
where
    T: serde::de::DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &S,
    ) -> Result<Self, AppError> {
        axum::extract::Path::<T>::from_request_parts(parts, state)
            .await
            .map(|axum::extract::Path(value)| Self(value))
            .map_err(|rejection| AppError::Validation(format!("path: {}", rejection.body_text())))
    }
}

/// Query-string parameters. Use this, never `axum::extract::Query`: a bad
/// value (`limit=abc`, a malformed id) becomes a 422 problem+json like
/// every other error, instead of axum's plain-text 400.
///
/// ```ignore
/// async fn list(auth: AuthContext, Query(filter): Query<ListFilter>) -> Result<Json<Page>, AppError>
/// ```
#[derive(Debug, Clone, Copy, Default)]
pub struct Query<T>(pub T);

impl<T, S> axum::extract::FromRequestParts<S> for Query<T>
where
    T: serde::de::DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &S,
    ) -> Result<Self, AppError> {
        axum::extract::Query::<T>::from_request_parts(parts, state)
            .await
            .map(|axum::extract::Query(value)| Self(value))
            .map_err(|rejection| AppError::Validation(format!("query: {}", rejection.body_text())))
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
