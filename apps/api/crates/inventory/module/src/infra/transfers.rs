//! transfers and transfer_units (migration 0015). Reads run under the
//! transfer policy: visible to the origin's and the destination's users.
//! Store names come from inventory_store_directory(), since one side may be
//! a store the caller can't access.

use kernel::TenantId;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

/// Inserts the transfer unless its idempotency key is taken (then `false`);
/// its units' reservations are judged on `at`.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    (id, from, to, key): (Uuid, Uuid, Uuid, Uuid),
    note: Option<&str>,
    at: OffsetDateTime,
) -> Inventory<bool> {
    let done = sqlx::query(
        "INSERT INTO transfers (id, tenant_id, from_store_id, to_store_id, idempotency_key, note,
                                judged_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT ON CONSTRAINT transfers_idempotency_key DO NOTHING",
    )
    .bind(id)
    .bind(tenant.as_uuid())
    .bind(from)
    .bind(to)
    .bind(key)
    .bind(note)
    .bind(at)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Inventory<Option<Uuid>> {
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM transfers WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id,)| id))
}

/// Puts the units in transit in `transfer`; the unit guard (0015) refuses
/// any unit not in stock at the transfer's origin.
pub(crate) async fn send_units(
    conn: &mut PgConnection,
    transfer: Uuid,
    units: &[Uuid],
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE units SET status = 'in_transit', store_id = NULL, transfer_id = $1
         WHERE id = ANY($2)",
    )
    .bind(transfer)
    .bind(units)
    .execute(conn)
    .await?;
    Ok(())
}

/// Locks the transfer for receiving or completing. `FOR UPDATE` applies the
/// transfer's update policy: `None` for a transfer the caller can't see or
/// whose destination they can't access. Returns (status, destination).
pub(crate) async fn lock(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<(String, Uuid)>> {
    let row = sqlx::query_as("SELECT status, to_store_id FROM transfers WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}

/// Receives the units of `codes` still in transit in `transfer` at
/// `store` (its destination); returns how many moved.
pub(crate) async fn receive(
    conn: &mut PgConnection,
    (transfer, store): (Uuid, Uuid),
    codes: &[String],
) -> Inventory<u64> {
    let done = sqlx::query(
        "UPDATE units SET status = 'in_stock', store_id = $2
         WHERE transfer_id = $1 AND status = 'in_transit' AND code = ANY($3)",
    )
    .bind(transfer)
    .bind(store)
    .bind(codes)
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// Completes the transfer if the caller may (`false`: the update policy
/// let no row through); its triggers settle what is still in transit.
pub(crate) async fn complete(
    conn: &mut PgConnection,
    id: Uuid,
    missing: Option<&str>,
) -> Inventory<bool> {
    let done = sqlx::query(
        "UPDATE transfers SET status = 'completed', missing_resolution = $2 WHERE id = $1",
    )
    .bind(id)
    .bind(missing)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

#[derive(sqlx::FromRow)]
pub(crate) struct TransferRow {
    pub id: Uuid,
    pub status: String,
    pub missing_resolution: Option<String>,
    pub from_store_id: Uuid,
    pub from_name: String,
    pub to_store_id: Uuid,
    pub to_name: String,
    pub note: Option<String>,
    pub created_at: OffsetDateTime,
    pub created_by: Uuid,
    pub author_name: String,
    pub completed_at: Option<OffsetDateTime>,
    pub completed_by: Option<Uuid>,
    pub completer_name: Option<String>,
    pub in_transit: i64,
    pub received: i64,
    pub returned: i64,
    pub lost: i64,
}

const HEADERS: &str = "
SELECT t.id, t.status, t.missing_resolution, t.from_store_id, fs.name AS from_name,
       t.to_store_id, ts.name AS to_name, t.note, t.created_at, t.created_by,
       a.display_name AS author_name, t.completed_at, t.completed_by,
       c.display_name AS completer_name,
       (SELECT count(*) FROM transfer_units l WHERE l.transfer_id = t.id AND l.state = 'in_transit') AS in_transit,
       (SELECT count(*) FROM transfer_units l WHERE l.transfer_id = t.id AND l.state = 'received') AS received,
       (SELECT count(*) FROM transfer_units l WHERE l.transfer_id = t.id AND l.state = 'returned') AS returned,
       (SELECT count(*) FROM transfer_units l WHERE l.transfer_id = t.id AND l.state = 'lost') AS lost
FROM transfers t
JOIN inventory_store_directory() fs ON fs.id = t.from_store_id
JOIN inventory_store_directory() ts ON ts.id = t.to_store_id
JOIN users a ON a.tenant_id = t.tenant_id AND a.id = t.created_by
LEFT JOIN users c ON c.tenant_id = t.tenant_id AND c.id = t.completed_by";

pub(crate) async fn header(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<TransferRow>> {
    let sql = format!("{HEADERS} WHERE t.id = $1");
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?)
}

pub(crate) struct TransferFilter {
    /// Transfers from or to this store.
    pub store: Option<Uuid>,
    pub status: Option<&'static str>,
    /// Strictly after `(created_at in µs since the epoch, id)`, newest first.
    pub after: Option<(i64, Uuid)>,
    pub limit: i64,
}

pub(crate) async fn headers(
    conn: &mut PgConnection,
    filter: &TransferFilter,
) -> Inventory<Vec<TransferRow>> {
    let (micros, id) = filter.after.unzip();
    let sql = format!(
        "{HEADERS}
         WHERE ($1::uuid IS NULL OR $1 IN (t.from_store_id, t.to_store_id))
           AND ($2::text IS NULL OR t.status = $2)
           AND ($3::bigint IS NULL
                OR (t.created_at, t.id) < (timestamptz 'epoch' + $3 * interval '1 microsecond', $4::uuid))
         ORDER BY t.created_at DESC, t.id DESC LIMIT $5"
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
pub(crate) struct LineRow {
    pub code: String,
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Option<Date>,
    pub state: String,
}

/// The transfer's lines by code (or only `codes`, when given).
pub(crate) async fn lines(
    conn: &mut PgConnection,
    transfer: Uuid,
    codes: Option<&[String]>,
) -> Inventory<Vec<LineRow>> {
    let rows = sqlx::query_as(
        "SELECT l.code, l.variant_id, l.lot_id, lot.code AS lot_code, lot.expires_on, l.state
         FROM transfer_units l
         JOIN lots lot ON lot.tenant_id = l.tenant_id AND lot.id = l.lot_id
         WHERE l.transfer_id = $1 AND ($2::text[] IS NULL OR l.code = ANY($2))
         ORDER BY l.code",
    )
    .bind(transfer)
    .bind(codes)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
