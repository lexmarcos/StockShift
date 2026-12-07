//! `/users/*`: user management, all behind `users.manage`.

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::extract::Authorized;
use platform::auth::password::RevealedPassword;
use platform::auth::permission::require::UsersManage;
use platform::http::{AppError, Json, Path, ProblemDetails};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::app::IdentityDeps;
use crate::app::users::{self, NewUser, UserChanges};
use crate::app::views::{UserStatus, UserView};

type Proof = Authorized<UsersManage>;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateUserRequest {
    pub email: String,
    pub display_name: String,
    /// Roles of this company to assign. Omitted = none.
    #[serde(default)]
    pub role_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CreatedUserResponse {
    pub user: UserView,
    /// Shown only in this response; hand it to the user, who must replace it
    /// on first login. The server keeps only its hash.
    pub temporary_password: RevealedPassword,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateUserRequest {
    pub display_name: Option<String>,
    /// Replaces the user's whole role set. Not allowed on yourself.
    pub role_ids: Option<Vec<Uuid>>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TemporaryPasswordResponse {
    /// Shown only in this response.
    pub temporary_password: RevealedPassword,
}

/// Users of the caller's company, oldest first.
#[utoipa::path(get, path = "/users", tag = "users",
    responses((status = 200, body = Vec<UserView>), (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing users.manage")))]
pub async fn list_users(
    proof: Proof,
    State(deps): State<IdentityDeps>,
) -> Result<Json<Vec<UserView>>, AppError> {
    Ok(Json(users::list_users(&deps, &proof).await?))
}

/// Creates a user with a server-generated temporary password, returned once.
#[utoipa::path(post, path = "/users", tag = "users", request_body = CreateUserRequest,
    responses(
        (status = 201, body = CreatedUserResponse),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails,
            description = "Missing users.manage, or a role carrying permissions the caller doesn't hold (owner: only owners)"),
        (status = 404, body = ProblemDetails, description = "A role id isn't one of this company's roles"),
        (status = 409, body = ProblemDetails, description = "Email already registered"),
        (status = 422, body = ProblemDetails),
        (status = 503, body = ProblemDetails, description = "Password hashing saturated")))]
pub async fn create_user(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Json(body): Json<CreateUserRequest>,
) -> Result<(StatusCode, Json<CreatedUserResponse>), AppError> {
    let input = NewUser {
        email: body.email,
        display_name: body.display_name,
        role_ids: body.role_ids,
    };
    let created = users::create_user(&deps, &proof, input).await?;
    let response = CreatedUserResponse {
        user: created.user,
        temporary_password: created.temporary_password,
    };
    Ok((StatusCode::CREATED, Json(response)))
}

#[utoipa::path(get, path = "/users/{id}", tag = "users", params(("id" = Uuid, Path)),
    responses((status = 200, body = UserView), (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails), (status = 404, body = ProblemDetails)))]
pub async fn show_user(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<UserView>, AppError> {
    Ok(Json(users::show_user(&deps, &proof, id).await?))
}

/// Renames a user and/or replaces their roles.
#[utoipa::path(patch, path = "/users/{id}", tag = "users", params(("id" = Uuid, Path)),
    request_body = UpdateUserRequest,
    responses(
        (status = 200, body = UserView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails,
            description = "Missing users.manage, the user outranks the caller, or a role beyond the caller's permissions"),
        (status = 404, body = ProblemDetails, description = "Unknown user or role"),
        (status = 409, body = ProblemDetails,
            description = "Own roles, or the company would lose its last active owner"),
        (status = 422, body = ProblemDetails)))]
pub async fn update_user(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateUserRequest>,
) -> Result<Json<UserView>, AppError> {
    let changes = UserChanges {
        display_name: body.display_name,
        role_ids: body.role_ids,
    };
    Ok(Json(users::update_user(&deps, &proof, id, changes).await?))
}

/// Disables a user: every session ends now and login is refused.
#[utoipa::path(post, path = "/users/{id}/disable", tag = "users", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Disabled (or already disabled); sessions revoked"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing users.manage, or the user outranks the caller"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails,
            description = "Yourself, or the company would lose its last active owner")))]
pub async fn disable_user(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    users::set_user_status(&deps, &proof, id, UserStatus::Disabled).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Enables a user again. Sessions from before the disable stay dead.
#[utoipa::path(post, path = "/users/{id}/enable", tag = "users", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Enabled (or already active)"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing users.manage, or the user outranks the caller"),
        (status = 404, body = ProblemDetails)))]
pub async fn enable_user(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    users::set_user_status(&deps, &proof, id, UserStatus::Active).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Issues a new temporary password, returned once; ends every session of the user.
#[utoipa::path(post, path = "/users/{id}/password-reset", tag = "users", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = TemporaryPasswordResponse),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing users.manage, or the user outranks the caller"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Yourself: use POST /auth/password"),
        (status = 503, body = ProblemDetails, description = "Password hashing saturated")))]
pub async fn reset_password(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<TemporaryPasswordResponse>, AppError> {
    let temporary_password = users::reset_password(&deps, &proof, id).await?;
    Ok(Json(TemporaryPasswordResponse { temporary_password }))
}
