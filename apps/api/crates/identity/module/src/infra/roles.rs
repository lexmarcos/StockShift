//! roles + role_permissions, always inside a TenantTx (RLS: own company only).

use std::collections::{BTreeMap, BTreeSet};

use kernel::TenantId;
use platform::auth::permission::Permission;
use platform::db::DbError;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::views::{RoleView, SystemRole};

type RoleRow = (Uuid, String, Option<String>, i64);

/// `user_roles → roles` is ON DELETE RESTRICT since migration 0006.
const ASSIGNMENT_FK: &str = "user_roles_tenant_id_role_id_fkey";
const RESTRICT_VIOLATION: &str = "23001";

/// One role (`Some(id)`) or all: default roles first (owner, manager, stock
/// operator, seller), then custom ones by age.
async fn fetch(conn: &mut PgConnection, only: Option<Uuid>) -> Result<Vec<RoleView>, DbError> {
    let rows: Vec<RoleRow> = sqlx::query_as(
        "SELECT r.id, r.name, r.system_key,
                (SELECT count(*) FROM user_roles ur WHERE ur.role_id = r.id)
         FROM roles r WHERE $1::uuid IS NULL OR r.id = $1
         ORDER BY array_position(ARRAY['owner', 'manager', 'stock_operator', 'seller'], r.system_key)
                  NULLS LAST, r.created_at, r.name, r.id",
    )
    .bind(only)
    .fetch_all(&mut *conn)
    .await?;
    with_permissions(conn, rows).await
}

pub(crate) async fn list(conn: &mut PgConnection) -> Result<Vec<RoleView>, DbError> {
    fetch(conn, None).await
}

pub(crate) async fn find(conn: &mut PgConnection, id: Uuid) -> Result<Option<RoleView>, DbError> {
    Ok(fetch(conn, Some(id)).await?.into_iter().next())
}

async fn with_permissions(
    conn: &mut PgConnection,
    rows: Vec<RoleRow>,
) -> Result<Vec<RoleView>, DbError> {
    let ids: Vec<Uuid> = rows.iter().map(|row| row.0).collect();
    let mut granted = permissions_by_role(conn, &ids).await?;
    rows.into_iter()
        .map(|(id, name, system_key, user_count)| {
            let system_key = SystemRole::from_db(system_key.as_deref())?;
            let permissions = match system_key {
                Some(SystemRole::Owner) => catalog(),
                _ => granted.remove(&id).unwrap_or_default(),
            };
            Ok(RoleView {
                id,
                name,
                system_key,
                permissions,
                user_count,
            })
        })
        .collect()
}

fn catalog() -> Vec<String> {
    let codes: BTreeSet<&str> = Permission::ALL.iter().map(|p| p.code()).collect();
    codes.into_iter().map(str::to_owned).collect()
}

async fn permissions_by_role(
    conn: &mut PgConnection,
    role_ids: &[Uuid],
) -> Result<BTreeMap<Uuid, Vec<String>>, DbError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT role_id, permission FROM role_permissions
         WHERE role_id = ANY($1) ORDER BY permission",
    )
    .bind(role_ids)
    .fetch_all(conn)
    .await?;
    let mut by_role: BTreeMap<Uuid, Vec<String>> = BTreeMap::new();
    for (role_id, permission) in rows {
        by_role.entry(role_id).or_default().push(permission);
    }
    Ok(by_role)
}

/// The subset of `ids` that are roles of the caller's company.
pub(crate) async fn existing(conn: &mut PgConnection, ids: &[Uuid]) -> Result<Vec<Uuid>, DbError> {
    let rows: Vec<(Uuid,)> = sqlx::query_as("SELECT id FROM roles WHERE id = ANY($1)")
        .bind(ids)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    id: Uuid,
    name: &str,
) -> Result<(), DbError> {
    sqlx::query("INSERT INTO roles (id, tenant_id, name) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(tenant_id.as_uuid())
        .bind(name)
        .execute(conn)
        .await?;
    Ok(())
}

pub(crate) async fn rename(conn: &mut PgConnection, id: Uuid, name: &str) -> Result<bool, DbError> {
    let done = sqlx::query("UPDATE roles SET name = $2 WHERE id = $1")
        .bind(id)
        .bind(name)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// The owner role's permissions are refused (SSROL) before any row is
/// touched: a set that changes no row (an empty one, since the owner role
/// has no rows) fires no trigger and would "succeed" (migration 0007). Same
/// SQL function the trigger calls, so one message for both paths.
async fn assert_permissions_editable(
    conn: &mut PgConnection,
    role_id: Uuid,
) -> Result<(), DbError> {
    sqlx::query("SELECT identity_assert_role_permissions_editable($1)")
        .bind(role_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Makes `permissions` the role's exact set, touching only the difference,
/// so the escalation triggers judge only real changes. Removes first: a
/// removal is judged on what the role's holders hold before the change
/// (migration 0008), not on a set the same request just raised.
pub(crate) async fn replace_permissions(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    role_id: Uuid,
    permissions: &BTreeSet<Permission>,
) -> Result<(), DbError> {
    assert_permissions_editable(conn, role_id).await?;
    let codes: Vec<&str> = permissions.iter().map(|p| p.code()).collect();
    sqlx::query("DELETE FROM role_permissions WHERE role_id = $1 AND NOT (permission = ANY($2))")
        .bind(role_id)
        .bind(&codes)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission)
         SELECT $1, $2, wanted FROM unnest($3::text[]) AS wanted
         WHERE NOT EXISTS (SELECT 1 FROM role_permissions WHERE role_id = $2 AND permission = wanted)",
    )
    .bind(tenant_id.as_uuid())
    .bind(role_id)
    .bind(&codes)
    .execute(conn)
    .await?;
    Ok(())
}

/// Outcome of [`delete`].
pub(crate) enum RoleDeletion {
    Deleted,
    Missing,
    /// Still assigned to someone: the RESTRICT foreign key refused it.
    InUse,
}

pub(crate) async fn delete(conn: &mut PgConnection, id: Uuid) -> Result<RoleDeletion, DbError> {
    let result = sqlx::query("DELETE FROM roles WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await;
    match result {
        Ok(done) if done.rows_affected() == 1 => Ok(RoleDeletion::Deleted),
        Ok(_) => Ok(RoleDeletion::Missing),
        Err(error) if is_assignment_fk(&error) => Ok(RoleDeletion::InUse),
        Err(error) => Err(error.into()),
    }
}

fn is_assignment_fk(error: &sqlx::Error) -> bool {
    error.as_database_error().is_some_and(|db| {
        db.code().as_deref() == Some(RESTRICT_VIOLATION) && db.constraint() == Some(ASSIGNMENT_FK)
    })
}
