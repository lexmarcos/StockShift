//! stock_counts, scans and lines (migration 0017), under the store policy:
//! a count belongs to its store. Lines come from inventory_count_lines(),
//! which reads scanned units in any store of the company.

use kernel::TenantId;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

/// Inserts the count unless its idempotency key is taken or its store
/// already has an open count (then `false`: the caller tells which).
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    (id, store, key): (Uuid, Uuid, Uuid),
    note: Option<&str>,
) -> Inventory<bool> {
    let done = sqlx::query(
        "INSERT INTO stock_counts (id, tenant_id, store_id, idempotency_key, note)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(tenant.as_uuid())
    .bind(store)
    .bind(key)
    .bind(note)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Inventory<Option<Uuid>> {
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM stock_counts WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id,)| id))
}

pub(crate) async fn open_in(conn: &mut PgConnection, store: Uuid) -> Inventory<Option<Uuid>> {
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM stock_counts WHERE store_id = $1 AND status = 'open'")
            .bind(store)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id,)| id))
}

/// Records a scan; a code scanned before is a no-op. An unknown code fails
/// the composite foreign key (`stock_count_scans_unit_fkey`), a closed
/// count the scan guard (SSCNT).
pub(crate) async fn scan(
    conn: &mut PgConnection,
    (count, store): (Uuid, Uuid),
    code: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO stock_count_scans (tenant_id, count_id, store_id, code)
         VALUES (current_tenant_id(), $1, $2, $3) ON CONFLICT (count_id, code) DO NOTHING",
    )
    .bind(count)
    .bind(store)
    .bind(code)
    .execute(conn)
    .await?;
    Ok(())
}

/// Closes the visible count (`false`: none); its triggers record the lines
/// and apply the choice, or refuse a closed count (SSCNT). Reservations are
/// judged on `at`.
pub(crate) async fn close(
    conn: &mut PgConnection,
    id: Uuid,
    (missing, bring_here): (&str, bool),
    at: OffsetDateTime,
) -> Inventory<bool> {
    let done = sqlx::query(
        "UPDATE stock_counts SET status = 'closed', missing_resolution = $2, bring_here = $3,
                                 judged_at = $4
         WHERE id = $1",
    )
    .bind(id)
    .bind(missing)
    .bind(bring_here)
    .bind(at)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

#[derive(sqlx::FromRow)]
pub(crate) struct CountRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub status: String,
    pub missing_resolution: Option<String>,
    pub bring_here: Option<bool>,
    pub note: Option<String>,
    pub created_at: OffsetDateTime,
    pub created_by: Uuid,
    pub author_name: String,
    pub closed_at: Option<OffsetDateTime>,
    pub closed_by: Option<Uuid>,
    pub closer_name: Option<String>,
    pub scanned_count: i64,
}

const HEADERS: &str = "
SELECT c.id, c.store_id, s.name AS store_name, c.status, c.missing_resolution, c.bring_here,
       c.note, c.created_at, c.created_by, a.display_name AS author_name, c.closed_at,
       c.closed_by, z.display_name AS closer_name,
       (SELECT count(*) FROM stock_count_scans x WHERE x.count_id = c.id) AS scanned_count
FROM stock_counts c
JOIN stores s ON s.tenant_id = c.tenant_id AND s.id = c.store_id
JOIN users a ON a.tenant_id = c.tenant_id AND a.id = c.created_by
LEFT JOIN users z ON z.tenant_id = c.tenant_id AND z.id = c.closed_by";

pub(crate) async fn header(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<CountRow>> {
    let sql = format!("{HEADERS} WHERE c.id = $1");
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?)
}

pub(crate) struct CountFilter {
    pub store: Option<Uuid>,
    pub status: Option<&'static str>,
    /// Strictly after `(created_at in µs since the epoch, id)`, newest first.
    pub after: Option<(i64, Uuid)>,
    pub limit: i64,
}

pub(crate) async fn headers(
    conn: &mut PgConnection,
    filter: &CountFilter,
) -> Inventory<Vec<CountRow>> {
    let (micros, id) = filter.after.unzip();
    let sql = format!(
        "{HEADERS}
         WHERE ($1::uuid IS NULL OR c.store_id = $1) AND ($2::text IS NULL OR c.status = $2)
           AND ($3::bigint IS NULL
                OR (c.created_at, c.id) < (timestamptz 'epoch' + $3 * interval '1 microsecond', $4::uuid))
         ORDER BY c.created_at DESC, c.id DESC LIMIT $5"
    );
    let query = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(filter.store)
        .bind(filter.status)
        .bind(micros)
        .bind(id)
        .bind(filter.limit);
    Ok(query.fetch_all(conn).await?)
}

#[derive(sqlx::FromRow)]
pub(crate) struct CountLineRow {
    pub code: String,
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Option<Date>,
    /// found, missing, other_store, in_transit, sold, written_off.
    pub place: String,
}

/// The count's lines by code: live while open, recorded once closed.
pub(crate) async fn lines(conn: &mut PgConnection, count: Uuid) -> Inventory<Vec<CountLineRow>> {
    let rows = sqlx::query_as(
        "SELECT l.code, l.variant_id, l.lot_id, lot.code AS lot_code, lot.expires_on, l.place
         FROM inventory_count_lines($1) l
         JOIN lots lot ON lot.id = l.lot_id
         ORDER BY l.code",
    )
    .bind(count)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
