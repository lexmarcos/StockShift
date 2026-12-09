//! stores and user_stores. Every query runs under the store policy
//! (migration 0013): only the caller's stores are visible.
//!
//! Member names and emails are read from `users` (the columns the app role
//! may read, 0003), as the catalog's price history does: identity exposes
//! no lookup function, and a user list is a platform fact, not identity's
//! business logic.

use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Inventory;
use crate::app::views::{Store, StoreMember, StoreRef};

const STORES: &str = "
SELECT s.id, s.name, s.archived,
       (SELECT count(*) FROM units u WHERE u.store_id = s.id AND u.status = 'in_stock') AS unit_count
FROM stores s";
const STORE_ORDER: &str = " ORDER BY lower(s.name), s.name, s.id";

fn store_from_row((id, name, archived, unit_count): (Uuid, String, bool, i64)) -> Store {
    Store {
        id,
        name,
        archived,
        unit_count,
    }
}

/// Visible stores (or just `only`), sorted by name.
pub(crate) async fn list(conn: &mut PgConnection, only: Option<Uuid>) -> Inventory<Vec<Store>> {
    let sql = format!("{STORES} WHERE $1::uuid IS NULL OR s.id = $1{STORE_ORDER}");
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(only)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(store_from_row).collect())
}

/// Visible stores `user` may access: all of them for an owner (identity's
/// `identity_is_owner`, 0006), else their memberships.
pub(crate) async fn of_user(conn: &mut PgConnection, user: Uuid) -> Inventory<Vec<Store>> {
    let sql = format!(
        "{STORES} WHERE identity_is_owner($1)
            OR EXISTS (SELECT 1 FROM user_stores us WHERE us.store_id = s.id AND us.user_id = $1)
         {STORE_ORDER}"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(user)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(store_from_row).collect())
}

pub(crate) async fn store_ref(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<StoreRef>> {
    let row: Option<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM stores WHERE id = $1")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|(id, name)| StoreRef { id, name }))
}

/// No RETURNING: a non-owner creator sees the row only from the next
/// statement, once the creator trigger has granted access.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    id: Uuid,
    name: &str,
) -> Inventory<()> {
    sqlx::query("INSERT INTO stores (id, tenant_id, name) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(tenant.as_uuid())
        .bind(name)
        .execute(conn)
        .await?;
    Ok(())
}

pub(crate) async fn rename(conn: &mut PgConnection, id: Uuid, name: &str) -> Inventory<bool> {
    let done = sqlx::query("UPDATE stores SET name = $2 WHERE id = $1")
        .bind(id)
        .bind(name)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn set_archived(
    conn: &mut PgConnection,
    id: Uuid,
    archived: bool,
) -> Inventory<bool> {
    let done = sqlx::query("UPDATE stores SET archived = $2 WHERE id = $1")
        .bind(id)
        .bind(archived)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn members(conn: &mut PgConnection, store: Uuid) -> Inventory<Vec<StoreMember>> {
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        "SELECT u.id, u.display_name, u.email FROM user_stores us
         JOIN users u ON u.tenant_id = us.tenant_id AND u.id = us.user_id
         WHERE us.store_id = $1 ORDER BY lower(u.display_name), u.email",
    )
    .bind(store)
    .fetch_all(conn)
    .await?;
    let members = rows
        .into_iter()
        .map(|(id, display_name, email)| StoreMember {
            id,
            display_name,
            email,
        });
    Ok(members.collect())
}

pub(crate) async fn member_ids(conn: &mut PgConnection, store: Uuid) -> Inventory<Vec<Uuid>> {
    let rows: Vec<(Uuid,)> = sqlx::query_as("SELECT user_id FROM user_stores WHERE store_id = $1")
        .bind(store)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// Users of the caller's company among `ids` (RLS hides the others).
pub(crate) async fn visible_users(conn: &mut PgConnection, ids: &[Uuid]) -> Inventory<Vec<Uuid>> {
    let rows: Vec<(Uuid,)> = sqlx::query_as("SELECT id FROM users WHERE id = ANY($1)")
        .bind(ids)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// One row per user; the membership guard (0013) judges each.
pub(crate) async fn add_members(
    conn: &mut PgConnection,
    store: Uuid,
    users: &[Uuid],
) -> Inventory<()> {
    sqlx::query(
        "INSERT INTO user_stores (tenant_id, user_id, store_id)
         SELECT current_tenant_id(), unnest($2::uuid[]), $1",
    )
    .bind(store)
    .bind(users)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) async fn remove_members(
    conn: &mut PgConnection,
    store: Uuid,
    users: &[Uuid],
) -> Inventory<()> {
    sqlx::query("DELETE FROM user_stores WHERE store_id = $1 AND user_id = ANY($2)")
        .bind(store)
        .bind(users)
        .execute(conn)
        .await?;
    Ok(())
}
