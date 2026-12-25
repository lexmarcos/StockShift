//! stock_entries (their kind: 0031), stock_entry_items and lots (migration
//! 0014).

use inventory_domain::EntryKind;
use kernel::TenantId;
use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

/// An entry's header as inserted.
pub(crate) struct EntryHeader<'a> {
    pub id: Uuid,
    pub store: Uuid,
    pub key: Uuid,
    pub kind: EntryKind,
    pub note: Option<&'a str>,
}

/// Inserts the entry unless its idempotency key is taken (then `false`).
/// A concurrent insert with the same key waits for the other transaction
/// and then does nothing: one entry per key, decided by the unique index.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    entry: &EntryHeader<'_>,
) -> Inventory<bool> {
    let done = sqlx::query(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key, kind, note)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT ON CONSTRAINT stock_entries_idempotency_key DO NOTHING",
    )
    .bind(entry.id)
    .bind(tenant.as_uuid())
    .bind(entry.store)
    .bind(entry.key)
    .bind(entry.kind.as_str())
    .bind(entry.note)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// The visible entry holding `key`.
pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Inventory<Option<Uuid>> {
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM stock_entries WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id,)| id))
}

/// The lot (variant, code, expiry), created if new. NULLs are not distinct
/// (`lots_identity_key`), so "no code, no expiry" is one lot per variant.
pub(crate) async fn lot(
    conn: &mut PgConnection,
    variant: Uuid,
    code: Option<&str>,
    expires_on: Option<Date>,
) -> Inventory<Uuid> {
    sqlx::query(
        "INSERT INTO lots (id, tenant_id, variant_id, code, expires_on)
         VALUES ($1, current_tenant_id(), $2, $3, $4)
         ON CONFLICT ON CONSTRAINT lots_identity_key DO NOTHING",
    )
    .bind(Uuid::now_v7())
    .bind(variant)
    .bind(code)
    .bind(expires_on)
    .execute(&mut *conn)
    .await?;
    let (id,): (Uuid,) = sqlx::query_as(
        "SELECT id FROM lots WHERE variant_id = $1
           AND code IS NOT DISTINCT FROM $2 AND expires_on IS NOT DISTINCT FROM $3",
    )
    .bind(variant)
    .bind(code)
    .bind(expires_on)
    .fetch_one(conn)
    .await?;
    Ok(id)
}

/// An entry line as stored.
pub(crate) struct ItemRow {
    pub entry: Uuid,
    pub store: Uuid,
    pub position: i16,
    pub lot: Uuid,
    pub variant: Uuid,
    pub quantity: i32,
    pub unit_cost_cents: i64,
}

pub(crate) async fn insert_item(conn: &mut PgConnection, item: &ItemRow) -> Inventory<()> {
    sqlx::query(
        "INSERT INTO stock_entry_items
           (tenant_id, entry_id, store_id, position, lot_id, variant_id, quantity, unit_cost_cents)
         VALUES (current_tenant_id(), $1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(item.entry)
    .bind(item.store)
    .bind(item.position)
    .bind(item.lot)
    .bind(item.variant)
    .bind(item.quantity)
    .bind(item.unit_cost_cents)
    .execute(conn)
    .await?;
    Ok(())
}

/// Inserts one unit per code; returns the codes inserted. A code another
/// unit of the company already has is skipped (`units_code_key`), so the
/// caller retries just those with fresh codes.
pub(crate) async fn insert_units(
    conn: &mut PgConnection,
    item: &ItemRow,
    codes: &[String],
) -> Inventory<Vec<String>> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "INSERT INTO units (id, tenant_id, code, variant_id, lot_id, entry_id, entry_position,
                            cost_cents, store_id)
         SELECT uuidv7(), current_tenant_id(), code, $2, $3, $4, $5, $6, $7
         FROM unnest($1::text[]) AS code
         ON CONFLICT ON CONSTRAINT units_code_key DO NOTHING
         RETURNING code",
    )
    .bind(codes)
    .bind(item.variant)
    .bind(item.lot)
    .bind(item.entry)
    .bind(item.position)
    .bind(item.unit_cost_cents)
    .bind(item.store)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|(code,)| code).collect())
}

#[derive(sqlx::FromRow)]
pub(crate) struct HeaderRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub created_at: OffsetDateTime,
    pub created_by: Uuid,
    pub author_name: String,
    pub kind: String,
    pub note: Option<String>,
    pub item_count: i64,
    pub unit_count: i64,
}

const HEADERS: &str = "
SELECT e.id, e.store_id, s.name AS store_name, e.created_at, e.created_by,
       u.display_name AS author_name, e.kind, e.note,
       (SELECT count(*) FROM stock_entry_items i WHERE i.entry_id = e.id) AS item_count,
       (SELECT coalesce(sum(i.quantity), 0)::bigint FROM stock_entry_items i
        WHERE i.entry_id = e.id) AS unit_count
FROM stock_entries e
JOIN stores s ON s.tenant_id = e.tenant_id AND s.id = e.store_id
JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.created_by";

pub(crate) async fn header(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<HeaderRow>> {
    let sql = format!("{HEADERS} WHERE e.id = $1");
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?)
}

/// Newest first, in `store` (or every visible store), strictly after the
/// cursor `(created_at in µs since the epoch, id)`; `limit` rows.
pub(crate) async fn headers(
    conn: &mut PgConnection,
    store: Option<Uuid>,
    after: Option<(i64, Uuid)>,
    limit: i64,
) -> Inventory<Vec<HeaderRow>> {
    let (micros, id) = after.unzip();
    let sql = format!(
        "{HEADERS}
         WHERE ($1::uuid IS NULL OR e.store_id = $1)
           AND ($2::bigint IS NULL
                OR (e.created_at, e.id) < (timestamptz 'epoch' + $2 * interval '1 microsecond', $3::uuid))
         ORDER BY e.created_at DESC, e.id DESC LIMIT $4"
    );
    let query = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(store)
        .bind(micros)
        .bind(id)
        .bind(limit);
    Ok(query.fetch_all(conn).await?)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LineRow {
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Option<Date>,
    pub quantity: i32,
    pub unit_cost_cents: CostCents,
    pub unit_codes: Vec<String>,
}

pub(crate) async fn lines(conn: &mut PgConnection, entry: Uuid) -> Inventory<Vec<LineRow>> {
    let rows = sqlx::query_as(
        "SELECT i.variant_id, i.lot_id, l.code AS lot_code, l.expires_on, i.quantity,
                i.unit_cost_cents,
                ARRAY(SELECT u.code FROM units u
                      WHERE u.entry_id = i.entry_id AND u.entry_position = i.position
                      ORDER BY u.id) AS unit_codes
         FROM stock_entry_items i
         JOIN lots l ON l.tenant_id = i.tenant_id AND l.id = i.lot_id
         WHERE i.entry_id = $1 ORDER BY i.position",
    )
    .bind(entry)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
