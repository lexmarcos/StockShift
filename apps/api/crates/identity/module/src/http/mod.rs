//! `/auth/*` routes. Signup and login are public (listed in the server's
//! PUBLIC_ROUTES); logout, me and password need a session. User and role
//! management live in `users` and `roles`, behind permissions; company
//! settings in `settings`.

mod logo;
mod roles;
mod settings;
mod users;

pub use logo::{CompanyLogoUpload, CompanyLogoView};
pub use roles::{CreateRoleRequest, UpdateRoleRequest};
pub use settings::{CompanySettingsView, UpdateCompanySettingsRequest};
pub use users::{
    CreateUserRequest, CreatedUserResponse, TemporaryPasswordResponse, UpdateUserRequest,
};

use axum::extract::{DefaultBodyLimit, FromRef, State};
use axum::http::header::{HeaderMap, SET_COOKIE};
use axum::http::{HeaderValue, StatusCode};
use platform::auth::cookie::SessionCookie;
use platform::auth::extract::AnySession;
use platform::auth::password::RawPassword;
use platform::auth::store::AuthStore;
use platform::client_ip::{ClientIp, ClientIpSource};
use platform::http::Json;
use platform::http::{AppError, ProblemDetails};
use platform::upload::MULTIPART_FRAMING;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::app::{self, ChangePasswordInput, IdentityDeps, LoginInput, SignupInput};

/// Logo upload bodies: the 2 MiB file plus room for multipart framing. The
/// exact file limit is checked on the field itself.
const LOGO_BODY_LIMIT: usize = identity_domain::MAX_LOGO_BYTES + MULTIPART_FRAMING;

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    IdentityDeps: FromRef<S>,
    AuthStore: FromRef<S>,
    SessionCookie: FromRef<S>,
    ClientIpSource: FromRef<S>,
{
    // Only the route that takes a file gets the larger body limit.
    let uploads = OpenApiRouter::new()
        .routes(routes!(logo::send_logo, logo::remove_logo))
        .layer(DefaultBodyLimit::max(LOGO_BODY_LIMIT));
    OpenApiRouter::new()
        .routes(routes!(signup))
        .routes(routes!(login))
        .routes(routes!(logout))
        .routes(routes!(me))
        .routes(routes!(change_password))
        .routes(routes!(users::list_users, users::create_user))
        .routes(routes!(users::show_user, users::update_user))
        .routes(routes!(users::disable_user))
        .routes(routes!(users::enable_user))
        .routes(routes!(users::reset_password))
        .routes(routes!(roles::list_roles, roles::create_role))
        .routes(routes!(roles::update_role, roles::delete_role))
        .routes(routes!(roles::list_permissions))
        .routes(routes!(
            settings::show_company_settings,
            settings::update_company_settings
        ))
        .routes(routes!(logo::logo_file))
        .merge(uploads)
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SignupRequest {
    pub company_name: String,
    pub display_name: String,
    pub email: String,
    pub password: RawPassword,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct LoginRequest {
    pub email: String,
    pub password: RawPassword,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ChangePasswordRequest {
    pub current_password: RawPassword,
    pub new_password: RawPassword,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MeResponse {
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    pub email: String,
    pub display_name: String,
    pub company_name: String,
    /// Permission codes, sorted; the owner gets every one.
    pub permissions: Vec<String>,
    /// While true, every route except me, logout and change-password answers 403.
    pub must_change_password: bool,
}

type WithCookie = (StatusCode, [(axum::http::HeaderName, HeaderValue); 1]);

/// Creates a company and its owner, and logs the owner in.
#[utoipa::path(post, path = "/auth/signup", tag = "auth", request_body = SignupRequest,
    responses(
        (status = 201, description = "Created; session cookie set"),
        (status = 409, body = ProblemDetails, description = "Email already registered"),
        (status = 422, body = ProblemDetails),
        (status = 429, body = ProblemDetails, description = "Too many signups from this address; see Retry-After"),
        (status = 503, body = ProblemDetails, description = "Password hashing saturated")))]
pub async fn signup(
    State(deps): State<IdentityDeps>,
    State(cookie): State<SessionCookie>,
    ClientIp(ip): ClientIp,
    Json(body): Json<SignupRequest>,
) -> Result<WithCookie, AppError> {
    let input = SignupInput {
        company_name: body.company_name,
        display_name: body.display_name,
        email: body.email,
        password: body.password,
        ip,
    };
    let token = app::signup(&deps, input).await?;
    Ok((StatusCode::CREATED, [(SET_COOKIE, cookie.issue(&token))]))
}

/// Opens a session. Failures don't say which part was wrong.
#[utoipa::path(post, path = "/auth/login", tag = "auth", request_body = LoginRequest,
    responses(
        (status = 204, description = "Logged in; session cookie set"),
        (status = 401, body = ProblemDetails, description = "Invalid email or password"),
        (status = 429, body = ProblemDetails, description = "Too many failures; see Retry-After"),
        (status = 503, body = ProblemDetails, description = "Password hashing saturated")))]
pub async fn login(
    State(deps): State<IdentityDeps>,
    State(cookie): State<SessionCookie>,
    ClientIp(ip): ClientIp,
    Json(body): Json<LoginRequest>,
) -> Result<WithCookie, AppError> {
    let input = LoginInput {
        email: body.email,
        password: body.password,
        ip,
    };
    let token = app::login(&deps, input).await?;
    Ok((StatusCode::NO_CONTENT, [(SET_COOKIE, cookie.issue(&token))]))
}

/// Revokes the current session and clears the cookie.
#[utoipa::path(post, path = "/auth/logout", tag = "auth",
    responses((status = 204, description = "Logged out"), (status = 401, body = ProblemDetails)))]
pub async fn logout(
    _session: AnySession,
    State(store): State<AuthStore>,
    State(cookie): State<SessionCookie>,
    headers: HeaderMap,
) -> Result<WithCookie, AppError> {
    // AnySession already proved the cookie holds a valid token.
    if let Some(Ok(token)) = SessionCookie::read(&headers) {
        store
            .revoke_session(&token.hash())
            .await
            .map_err(|error| AppError::Internal(error.to_string()))?;
    }
    Ok((StatusCode::NO_CONTENT, [(SET_COOKIE, cookie.clear())]))
}

/// The logged-in user, their company and permissions. Works during a pending
/// password change, so the web can send the user to that screen.
#[utoipa::path(get, path = "/auth/me", tag = "auth",
    responses((status = 200, body = MeResponse), (status = 401, body = ProblemDetails)))]
pub async fn me(
    State(deps): State<IdentityDeps>,
    AnySession(context): AnySession,
) -> Result<Json<MeResponse>, AppError> {
    let me = app::me(&deps, context)
        .await
        .map_err(|error| AppError::Internal(error.to_string()))?;
    let mut permissions: Vec<String> = me
        .permissions()
        .into_iter()
        .map(|p| p.code().to_owned())
        .collect();
    permissions.sort();
    Ok(Json(MeResponse {
        user_id: me.context.user_id().as_uuid(),
        tenant_id: me.context.tenant_id().as_uuid(),
        permissions,
        must_change_password: me.context.must_change_password(),
        email: me.email,
        display_name: me.display_name,
        company_name: me.company_name,
    }))
}

/// Changes the caller's password. Works during a pending password change
/// (that's how a temporary password gets replaced) and clears it. Every other
/// session of the user ends; this one stays logged in.
#[utoipa::path(post, path = "/auth/password", tag = "auth", request_body = ChangePasswordRequest,
    responses(
        (status = 204, description = "Changed; other sessions revoked, this one kept"),
        (status = 401, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Changed meanwhile by another request"),
        (status = 422, body = ProblemDetails,
            description = "current_password incorrect, or new_password outside the policy or equal to it"),
        (status = 429, body = ProblemDetails,
            description = "Too many failures for this email or IP (shared with login); see Retry-After"),
        (status = 503, body = ProblemDetails, description = "Password hashing saturated")))]
pub async fn change_password(
    AnySession(context): AnySession,
    State(deps): State<IdentityDeps>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    Json(body): Json<ChangePasswordRequest>,
) -> Result<StatusCode, AppError> {
    // AnySession already resolved this cookie; its hash names the session to keep.
    let session = SessionCookie::read(&headers)
        .and_then(Result::ok)
        .ok_or(AppError::Unauthorized)?
        .hash();
    let input = ChangePasswordInput {
        context,
        session,
        current_password: body.current_password,
        new_password: body.new_password,
        ip,
    };
    app::change_password(&deps, input).await?;
    Ok(StatusCode::NO_CONTENT)
}
