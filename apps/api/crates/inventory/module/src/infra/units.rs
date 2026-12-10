//! units and unit_movements, for lookups (migration 0014).

use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

#[derive(sqlx::FromRow)]
pub(crate) struct UnitRow {
    pub id: Uuid,
    pub code: String,
    pub status: String,
    pub store_id: Option<Uuid>,
    pub store_name: Option<String>,
    pub cost_cents: CostCents,
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Option<Date>,
    pub expired: bool,
    pub price_override: Option<i64>,
    pub received_at: OffsetDateTime,
}

/// The visible unit with `code`; `expired` judged on `now`'s date in the
/// company's timezone (inventory_local_date, 0014).
pub(crate) async fn by_code(
    conn: &mut PgConnection,
    code: &str,
    now: OffsetDateTime,
) -> Inventory<Option<UnitRow>> {
    let row = sqlx::query_as(
        "SELECT u.id, u.code, u.status, u.store_id, s.name AS store_name, u.cost_cents,
                u.variant_id, u.lot_id, l.code AS lot_code, l.expires_on,
                coalesce(l.expires_on < inventory_local_date($2), false) AS expired,
                sp.sale_price_cents AS price_override, u.received_at
         FROM units u
         JOIN lots l ON l.tenant_id = u.tenant_id AND l.id = u.lot_id
         LEFT JOIN stores s ON s.tenant_id = u.tenant_id AND s.id = u.store_id
         LEFT JOIN store_prices sp ON sp.store_id = u.store_id AND sp.variant_id = u.variant_id
         WHERE u.code = $1",
    )
    .bind(code)
    .bind(now)
    .fetch_optional(conn)
    .await?;
    Ok(row)
}

#[derive(sqlx::FromRow)]
pub(crate) struct MovementRow {
    pub kind: String,
    pub at: OffsetDateTime,
    pub by_user: Uuid,
    pub by_name: String,
    pub from_store: Option<Uuid>,
    pub from_name: Option<String>,
    pub to_store: Option<Uuid>,
    pub to_name: Option<String>,
    pub reference_kind: Option<String>,
    pub reference_id: Option<Uuid>,
    pub reason: Option<String>,
    pub note: Option<String>,
}

/// A unit's movements, oldest first. Store names from the company's
/// directory: the caller saw the unit move, so they see where it went.
pub(crate) async fn history(conn: &mut PgConnection, unit: Uuid) -> Inventory<Vec<MovementRow>> {
    let rows = sqlx::query_as(
        "SELECT m.kind, m.at, m.by_user, u.display_name AS by_name,
                m.from_store, fs.name AS from_name, m.to_store, ts.name AS to_name,
                m.reference_kind, m.reference_id, m.reason, m.note
         FROM unit_movements m
         JOIN users u ON u.tenant_id = m.tenant_id AND u.id = m.by_user
         LEFT JOIN inventory_store_directory() fs ON fs.id = m.from_store
         LEFT JOIN inventory_store_directory() ts ON ts.id = m.to_store
         WHERE m.unit_id = $1 ORDER BY m.at, m.id",
    )
    .bind(unit)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
