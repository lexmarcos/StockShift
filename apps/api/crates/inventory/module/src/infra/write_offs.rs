//! write_offs and the units they take out of stock (migration 0014).

use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Inventory;

/// Inserts the write-off unless its idempotency key is taken (then `false`).
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    (id, store, key): (Uuid, Uuid, Uuid),
    (reason, note): (&str, Option<&str>),
) -> Inventory<bool> {
    let done = sqlx::query(
        "INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, note)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT ON CONSTRAINT write_offs_idempotency_key DO NOTHING",
    )
    .bind(id)
    .bind(tenant.as_uuid())
    .bind(store)
    .bind(key)
    .bind(reason)
    .bind(note)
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
pub(crate) async fn lock_units(
    conn: &mut PgConnection,
    codes: &[String],
) -> Inventory<Vec<LockedUnit>> {
    let rows: Vec<(Uuid, String, String, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, code, status, store_id FROM units WHERE code = ANY($1) ORDER BY code FOR NO KEY UPDATE",
    )
    .bind(codes)
    .fetch_all(conn)
    .await?;
    let units = rows
        .into_iter()
        .map(|(id, code, status, store_id)| LockedUnit {
            id,
            code,
            status,
            store_id,
        });
    Ok(units.collect())
}

/// The visible unit with `code`, unlocked: one the caller may read but not
/// lock (a unit in transit seen from its origin).
pub(crate) async fn visible_unit(
    conn: &mut PgConnection,
    code: &str,
) -> Inventory<Option<LockedUnit>> {
    let row: Option<(Uuid, String, String, Option<Uuid>)> =
        sqlx::query_as("SELECT id, code, status, store_id FROM units WHERE code = $1")
            .bind(code)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id, code, status, store_id)| LockedUnit {
        id,
        code,
        status,
        store_id,
    }))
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

/// (reason, codes sorted) of a visible write-off.
pub(crate) async fn view(
    conn: &mut PgConnection,
    id: Uuid,
) -> Inventory<Option<(String, Vec<String>)>> {
    let row = sqlx::query_as(
        "SELECT w.reason, ARRAY(SELECT u.code FROM units u WHERE u.write_off_id = w.id ORDER BY u.code)
         FROM write_offs w WHERE w.id = $1",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?;
    Ok(row)
}
