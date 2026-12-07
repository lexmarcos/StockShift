//! `/roles/*` and `/permissions`: role management behind `roles.manage`;
//! the role list is also open to `users.manage` (needed to assign roles).

use axum::extract::State;
use axum::http::StatusCode;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::RolesManage;
use platform::http::{AppError, Json, Path, ProblemDetails};
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::app::IdentityDeps;
use crate::app::roles::{self, NewRole, RoleChanges, ViewRolesProof};
use crate::app::views::RoleView;

type Proof = Authorized<RolesManage>;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateRoleRequest {
    pub name: String,
    /// Permission codes from `GET /permissions`.
    #[serde(default)]
    pub permissions: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateRoleRequest {
    pub name: Option<String>,
    /// Replaces the role's whole permission set.
    pub permissions: Option<Vec<String>>,
}

/// Roles of the caller's company with their permissions: defaults first.
#[utoipa::path(get, path = "/roles", tag = "roles",
    responses((status = 200, body = Vec<RoleView>), (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs users.manage or roles.manage")))]
pub async fn list_roles(
    proof: ViewRolesProof,
    State(deps): State<IdentityDeps>,
) -> Result<Json<Vec<RoleView>>, AppError> {
    Ok(Json(roles::list_roles(&deps, &proof).await?))
}

/// The permission catalog: every code a role can carry.
#[utoipa::path(get, path = "/permissions", tag = "roles",
    responses((status = 200, body = Vec<String>), (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing roles.manage")))]
pub async fn list_permissions(proof: Proof) -> Json<Vec<String>> {
    let codes = roles::permission_catalog(&proof)
        .into_iter()
        .map(|permission| permission.code().to_owned())
        .collect();
    Json(codes)
}

/// Creates a custom role carrying only permissions the caller holds.
#[utoipa::path(post, path = "/roles", tag = "roles", request_body = CreateRoleRequest,
    responses(
        (status = 201, body = RoleView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing roles.manage, or a permission the caller doesn't hold"),
        (status = 409, body = ProblemDetails, description = "Name already used in this company"),
        (status = 422, body = ProblemDetails, description = "Invalid name or unknown permission code")))]
pub async fn create_role(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Json(body): Json<CreateRoleRequest>,
) -> Result<(StatusCode, Json<RoleView>), AppError> {
    let input = NewRole {
        name: body.name,
        permissions: body.permissions,
    };
    let role = roles::create_role(&deps, &proof, input).await?;
    Ok((StatusCode::CREATED, Json(role)))
}

/// Renames a role and/or replaces its permissions. The owner role is immutable.
#[utoipa::path(patch, path = "/roles/{id}", tag = "roles", params(("id" = Uuid, Path)),
    request_body = UpdateRoleRequest,
    responses(
        (status = 200, body = RoleView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails,
            description = "Missing roles.manage, or the role/permissions go beyond what the caller holds"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Owner role, or name already used"),
        (status = 422, body = ProblemDetails)))]
pub async fn update_role(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateRoleRequest>,
) -> Result<Json<RoleView>, AppError> {
    let changes = RoleChanges {
        name: body.name,
        permissions: body.permissions,
    };
    Ok(Json(roles::update_role(&deps, &proof, id, changes).await?))
}

/// Deletes an unassigned custom role.
#[utoipa::path(delete, path = "/roles/{id}", tag = "roles", params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted"),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails,
            description = "Missing roles.manage, or the role carries permissions the caller doesn't hold"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Default role, or still assigned to users")))]
pub async fn delete_role(
    proof: Proof,
    State(deps): State<IdentityDeps>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    roles::delete_role(&deps, &proof, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
