//! customers (migration 0020).

use kernel::TenantId;
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::Sales;

#[derive(sqlx::FromRow)]
pub(crate) struct CustomerRow {
    pub id: Uuid,
    pub name: String,
    pub phone: Option<String>,
    pub archived: bool,
    pub created_at: OffsetDateTime,
    pub name_key: String,
}

const COLUMNS: &str = "id, name, phone, archived, created_at, name_key";

/// The unique phone index refuses a phone the company already has.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    id: Uuid,
    (name, phone): (&str, Option<&str>),
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO customers (id, tenant_id, name, phone) VALUES ($1, $2, $3, $4)")
        .bind(id)
        .bind(tenant.as_uuid())
        .bind(name)
        .bind(phone)
        .execute(conn)
        .await?;
    Ok(())
}

/// What a PATCH changes: `None` keeps the column.
pub(crate) struct CustomerChange<'a> {
    pub name: Option<&'a str>,
    /// `Some(None)` clears the phone.
    pub phone: Option<Option<&'a str>>,
}

/// `false` when the customer isn't visible.
pub(crate) async fn update(
    conn: &mut PgConnection,
    id: Uuid,
    change: &CustomerChange<'_>,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE customers SET name = coalesce($2, name),
                phone = CASE WHEN $3 THEN $4 ELSE phone END
         WHERE id = $1",
    )
    .bind(id)
    .bind(change.name)
    .bind(change.phone.is_some())
    .bind(change.phone.flatten())
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn set_archived(conn: &mut PgConnection, id: Uuid, archived: bool) -> Sales<bool> {
    let done = sqlx::query("UPDATE customers SET archived = $2 WHERE id = $1")
        .bind(id)
        .bind(archived)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn by_id(conn: &mut PgConnection, id: Uuid) -> Sales<Option<CustomerRow>> {
    let sql = format!("SELECT {COLUMNS} FROM customers WHERE id = $1");
    let row = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}

/// What a listing asks for.
pub(crate) struct CustomerFilter<'a> {
    pub archived: bool,
    /// Matched against the folded name (`catalog_fold`, `strpos`).
    pub search: Option<&'a str>,
    /// Matched inside the phone digits.
    pub digits: Option<&'a str>,
    pub after: Option<(String, Uuid)>,
    pub limit: i64,
}

/// By folded name, then id (keyset after `after`).
pub(crate) async fn list(
    conn: &mut PgConnection,
    filter: &CustomerFilter<'_>,
) -> Sales<Vec<CustomerRow>> {
    let (after_key, after_id) = filter.after.clone().unzip();
    let sql = format!(
        "SELECT {COLUMNS} FROM customers
         WHERE archived = $1
           AND ($2::text IS NULL OR strpos(name_key, catalog_fold($2)) > 0
                OR strpos(phone, $3) > 0)
           AND ($4::text IS NULL OR (name_key, id) > ($4, $5::uuid))
         ORDER BY name_key, id LIMIT $6"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(filter.archived)
        .bind(filter.search)
        .bind(filter.digits)
        .bind(after_key)
        .bind(after_id)
        .bind(filter.limit)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}
