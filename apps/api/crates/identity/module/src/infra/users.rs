//! users + user_roles, always inside a TenantTx: RLS limits every statement
//! to the caller's company, so an id from another company matches no row.

use std::collections::BTreeMap;

use kernel::TenantId;
use platform::auth::password::PasswordHash;
use platform::db::DbError;
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::views::{RoleRef, SystemRole, UserStatus, UserView};

type UserRow = (Uuid, String, String, String, bool, OffsetDateTime);
type AssignmentRow = (Uuid, Uuid, String, Option<String>);

/// One user (`Some(id)`) or all of them, oldest first.
async fn fetch(conn: &mut PgConnection, only: Option<Uuid>) -> Result<Vec<UserView>, DbError> {
    let rows: Vec<UserRow> = sqlx::query_as(
        "SELECT id, email, display_name, status, must_change_password, created_at FROM users
         WHERE $1::uuid IS NULL OR id = $1 ORDER BY created_at, id",
    )
    .bind(only)
    .fetch_all(&mut *conn)
    .await?;
    with_roles(conn, rows).await
}

/// Every user of the company, oldest first.
pub(crate) async fn list(conn: &mut PgConnection) -> Result<Vec<UserView>, DbError> {
    fetch(conn, None).await
}

pub(crate) async fn find(conn: &mut PgConnection, id: Uuid) -> Result<Option<UserView>, DbError> {
    Ok(fetch(conn, Some(id)).await?.into_iter().next())
}

async fn with_roles(conn: &mut PgConnection, rows: Vec<UserRow>) -> Result<Vec<UserView>, DbError> {
    let ids: Vec<Uuid> = rows.iter().map(|row| row.0).collect();
    let mut roles = roles_by_user(conn, &ids).await?;
    rows.into_iter()
        .map(
            |(id, email, display_name, status, must_change_password, created_at)| {
                Ok(UserView {
                    id,
                    email,
                    display_name,
                    status: UserStatus::from_db(&status)?,
                    must_change_password,
                    created_at,
                    roles: roles.remove(&id).unwrap_or_default(),
                })
            },
        )
        .collect()
}

async fn roles_by_user(
    conn: &mut PgConnection,
    user_ids: &[Uuid],
) -> Result<BTreeMap<Uuid, Vec<RoleRef>>, DbError> {
    let rows: Vec<AssignmentRow> = sqlx::query_as(
        "SELECT ur.user_id, r.id, r.name, r.system_key
         FROM user_roles ur JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
         WHERE ur.user_id = ANY($1) ORDER BY r.name, r.id",
    )
    .bind(user_ids)
    .fetch_all(conn)
    .await?;
    let mut by_user: BTreeMap<Uuid, Vec<RoleRef>> = BTreeMap::new();
    for (user_id, id, name, system_key) in rows {
        let system_key = SystemRole::from_db(system_key.as_deref())?;
        let role = RoleRef {
            id,
            name,
            system_key,
        };
        by_user.entry(user_id).or_default().push(role);
    }
    Ok(by_user)
}

/// A new user of the caller's company, with a temporary password.
pub(crate) struct NewUserRow<'a> {
    pub id: Uuid,
    pub tenant_id: TenantId,
    pub email: &'a str,
    pub display_name: &'a str,
    pub password_hash: &'a PasswordHash,
}

pub(crate) async fn insert(conn: &mut PgConnection, user: NewUserRow<'_>) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO users (id, tenant_id, email, display_name, password_hash, must_change_password)
         VALUES ($1, $2, $3, $4, $5, true)",
    )
    .bind(user.id)
    .bind(user.tenant_id.as_uuid())
    .bind(user.email)
    .bind(user.display_name)
    .bind(user.password_hash.as_str())
    .execute(conn)
    .await?;
    Ok(())
}

/// `false` when no such user is visible (unknown, or another company's).
pub(crate) async fn set_display_name(
    conn: &mut PgConnection,
    id: Uuid,
    display_name: &str,
) -> Result<bool, DbError> {
    let done = sqlx::query("UPDATE users SET display_name = $2 WHERE id = $1")
        .bind(id)
        .bind(display_name)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// Sessions end in the database when a user is disabled (migration 0006).
pub(crate) async fn set_status(
    conn: &mut PgConnection,
    id: Uuid,
    status: UserStatus,
) -> Result<bool, DbError> {
    let done = sqlx::query("UPDATE users SET status = $2 WHERE id = $1")
        .bind(id)
        .bind(status.as_str())
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// Replaces the password with a temporary one; the database ends every
/// session of the user (migration 0006).
pub(crate) async fn set_temporary_password(
    conn: &mut PgConnection,
    id: Uuid,
    hash: &PasswordHash,
) -> Result<bool, DbError> {
    let done = sqlx::query(
        "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1",
    )
    .bind(id)
    .bind(hash.as_str())
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Makes `role_ids` the user's exact role set, touching only the difference,
/// so every row the escalation triggers see is a real change. Removes before
/// it adds: a removal is judged on what the target holds before the change
/// (migration 0008), and a swap that added first would be judged on the
/// raised set (a seller swapped to a manager's role would look like a peer).
pub(crate) async fn replace_roles(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    user_id: Uuid,
    role_ids: &[Uuid],
) -> Result<(), DbError> {
    sqlx::query("DELETE FROM user_roles WHERE user_id = $1 AND NOT (role_id = ANY($2))")
        .bind(user_id)
        .bind(role_ids)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO user_roles (tenant_id, user_id, role_id)
         SELECT $1, $2, wanted FROM unnest($3::uuid[]) AS wanted
         WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = $2 AND role_id = wanted)",
    )
    .bind(tenant_id.as_uuid())
    .bind(user_id)
    .bind(role_ids)
    .execute(conn)
    .await?;
    Ok(())
}
