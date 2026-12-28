//! write_offs and the units they take out of stock (migration 0014), and
//! the units any document locks, with their reservations (0026).

use kernel::TenantId;
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::Inventory;

/// Inserts the write-off unless its idempotency key is taken (then `false`);
/// its units' reservations are judged on `at`.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    (id, store, key): (Uuid, Uuid, Uuid),
    (reason, note): (&str, Option<&str>),
    at: OffsetDateTime,
) -> Inventory<bool> {
    let done = sqlx::query(
        "INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, note, judged_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT ON CONSTRAINT write_offs_idempotency_key DO NOTHING",
    )
    .bind(id)
    .bind(tenant.as_uuid())
    .bind(store)
    .bind(key)
    .bind(reason)
    .bind(note)
    .bind(at)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Inventory<Option<Uuid>> {
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM write_offs WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id,)| id))
}

/// A unit as it stands once locked.
#[derive(Debug)]
pub(crate) struct LockedUnit {
    pub id: Uuid,
    pub code: String,
    pub status: String,
    pub store_id: Option<Uuid>,
    /// Reserved by a payment link until then, if it is.
    pub held_until: Option<OffsetDateTime>,
}

type UnitColumns = (Uuid, String, String, Option<Uuid>);

fn free_unit((id, code, status, store_id): UnitColumns) -> LockedUnit {
    LockedUnit {
        id,
        code,
        status,
        store_id,
        held_until: None,
    }
}

/// Locks the visible units with these codes, in code order: two write-offs
/// sharing units lock them in the same order, so they queue instead of
/// deadlocking. Read after the lock, so a unit another write-off just took
/// shows its new status.
///
/// `FOR NO KEY UPDATE`, the level the status UPDATE takes anyway, not `FOR
/// UPDATE`: a count closing first takes KEY SHARE on every unit it lists
/// (its lines' foreign key) and only then locks the ones it changes; a
/// `FOR UPDATE` here conflicted with that KEY SHARE and the two upgrades
/// deadlocked (seen in `sales_concurrency.rs`, 0022).
///
/// Reservations are read in a statement of their own, after the lock: a
/// payment link made while this one waited is then seen.
pub(crate) async fn lock_units(
    conn: &mut PgConnection,
    codes: &[String],
    at: OffsetDateTime,
) -> Inventory<Vec<LockedUnit>> {
    let rows: Vec<UnitColumns> = sqlx::query_as(
        "SELECT id, code, status, store_id FROM units WHERE code = ANY($1) ORDER BY code FOR NO KEY UPDATE",
    )
    .bind(codes)
    .fetch_all(&mut *conn)
    .await?;
    let mut units: Vec<LockedUnit> = rows.into_iter().map(free_unit).collect();
    let held = held_among(conn, &units, at).await?;
    for (id, until) in held {
        if let Some(unit) = units.iter_mut().find(|unit| unit.id == id) {
            unit.held_until = Some(until);
        }
    }
    Ok(units)
}

/// (id, until) of the units a payment link reserves as of `at`.
async fn held_among(
    conn: &mut PgConnection,
    units: &[LockedUnit],
    at: OffsetDateTime,
) -> Inventory<Vec<(Uuid, OffsetDateTime)>> {
    let ids: Vec<Uuid> = units.iter().map(|unit| unit.id).collect();
    let rows = sqlx::query_as(
        "SELECT held.id, held.until
         FROM (SELECT id, sales_unit_held_until(id, $2) AS until FROM unnest($1::uuid[]) AS id) AS held
         WHERE held.until IS NOT NULL",
    )
    .bind(ids)
    .bind(at)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// The visible unit with `code`, unlocked: one the caller may read but not
/// lock (a unit in transit seen from its origin).
pub(crate) async fn visible_unit(
    conn: &mut PgConnection,
    code: &str,
) -> Inventory<Option<LockedUnit>> {
    let row: Option<UnitColumns> =
        sqlx::query_as("SELECT id, code, status, store_id FROM units WHERE code = $1")
            .bind(code)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(free_unit))
}

/// The status change; the unit guard and the write-off store foreign key
/// (0014) refuse any unit that isn't in stock in the write-off's store.
pub(crate) async fn take_units(
    conn: &mut PgConnection,
    write_off: Uuid,
    units: &[Uuid],
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE units SET status = 'written_off', write_off_id = $1 WHERE id = ANY($2)")
        .bind(write_off)
        .bind(units)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(sqlx::FromRow)]
pub(crate) struct WriteOffRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub reason: String,
    pub note: Option<String>,
    /// Its units', sorted.
    pub codes: Vec<String>,
}

/// A visible write-off.
pub(crate) async fn row(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<WriteOffRow>> {
    let row = sqlx::query_as(
        "SELECT w.id, w.store_id, w.reason, w.note,
                ARRAY(SELECT u.code FROM units u WHERE u.write_off_id = w.id ORDER BY u.code) AS codes
         FROM write_offs w WHERE w.id = $1",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?;
    Ok(row)
}
