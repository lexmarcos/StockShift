//! Role management for holders of `roles.manage`, plus the read-only views
//! user managers need to assign roles.
//!
//! Owner immutability, default-role protection and "only what you hold" are
//! enforced by the database (migration 0006).

use identity_domain::Name;
use platform::auth::extract::{AnyOf, Authorized};
use platform::auth::permission::Permission;
use platform::auth::permission::require::{RolesManage, UsersManage};
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::IdentityDeps;
use super::manage::{ManageError, Managed, parse_permissions};
use super::views::RoleView;
use crate::infra::roles::{self, RoleDeletion};

type Proof = Authorized<RolesManage>;
/// Assigning roles (users.manage) and editing them (roles.manage) both need the list.
pub(crate) type ViewRolesProof = Authorized<AnyOf<UsersManage, RolesManage>>;

pub(crate) async fn list_roles(
    deps: &IdentityDeps,
    proof: &ViewRolesProof,
) -> Managed<Vec<RoleView>> {
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    let all = roles::list(tx.conn()).await?;
    tx.commit().await?;
    Ok(all)
}

/// The permission catalog, sorted by code. Static: no database needed.
pub(crate) fn permission_catalog(_proof: &Proof) -> Vec<Permission> {
    let mut all = Permission::ALL.to_vec();
    all.sort_by_key(|permission| permission.code());
    all
}

pub(crate) struct NewRole {
    pub name: String,
    pub permissions: Vec<String>,
}

/// Creates a custom role. The caller must hold every permission they put in it.
pub(crate) async fn create_role(
    deps: &IdentityDeps,
    proof: &Proof,
    input: NewRole,
) -> Managed<RoleView> {
    let name = Name::parse("name", &input.name)?;
    let permissions = parse_permissions(&input.permissions)?;
    let context = proof.context();
    let mut tx = TenantTx::begin(&deps.db, context).await?;
    let id = Uuid::now_v7();
    roles::insert(tx.conn(), context.tenant_id(), id, name.as_str()).await?;
    roles::replace_permissions(tx.conn(), context.tenant_id(), id, &permissions).await?;
    let role = visible_role(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(role)
}

/// Fields to change; `None` keeps the current value. `permissions` replaces the set.
pub(crate) struct RoleChanges {
    pub name: Option<String>,
    pub permissions: Option<Vec<String>>,
}

pub(crate) async fn update_role(
    deps: &IdentityDeps,
    proof: &Proof,
    id: Uuid,
    changes: RoleChanges,
) -> Managed<RoleView> {
    let name = changes
        .name
        .map(|name| Name::parse("name", &name))
        .transpose()?;
    let permissions = changes
        .permissions
        .map(|codes| parse_permissions(&codes))
        .transpose()?;
    let context = proof.context();
    let mut tx = TenantTx::begin(&deps.db, context).await?;
    visible_role(tx.conn(), id).await?;
    if let Some(name) = name {
        roles::rename(tx.conn(), id, name.as_str()).await?;
    }
    if let Some(permissions) = permissions {
        roles::replace_permissions(tx.conn(), context.tenant_id(), id, &permissions).await?;
    }
    let role = visible_role(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(role)
}

/// Deletes an unassigned custom role. An assigned one is refused (409)
/// rather than silently stripped from its users.
pub(crate) async fn delete_role(deps: &IdentityDeps, proof: &Proof, id: Uuid) -> Managed<()> {
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    match roles::delete(tx.conn(), id).await? {
        RoleDeletion::Deleted => {}
        RoleDeletion::Missing => return Err(not_found_role(id)),
        RoleDeletion::InUse => return Err(ManageError::RoleInUse(id)),
    }
    tx.commit().await?;
    Ok(())
}

async fn visible_role(conn: &mut PgConnection, id: Uuid) -> Managed<RoleView> {
    roles::find(conn, id).await?.ok_or(not_found_role(id))
}

fn not_found_role(id: Uuid) -> ManageError {
    ManageError::NotFound {
        resource: "role",
        id,
    }
}
