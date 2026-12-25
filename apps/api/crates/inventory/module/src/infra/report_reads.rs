//! What the stock reports add up (migrations 0013–0015, 0026–0027), inside
//! the caller's stores (row security); `store` narrows it to one.

use kernel::DatePeriod;
use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

#[derive(sqlx::FromRow)]
pub(crate) struct ExpiringRow {
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Date,
    pub store_id: Uuid,
    pub store_name: String,
    pub units: i64,
    pub reserved_units: i64,
    pub cost_cents: CostCents,
}

/// Units in stock whose lot expires on `until` or before, per lot and store.
/// `reserved_units`: held by a payment link at `at` (still on the shelf).
pub(crate) async fn expiring(
    conn: &mut PgConnection,
    until: Date,
    at: OffsetDateTime,
    store: Option<Uuid>,
) -> Inventory<Vec<ExpiringRow>> {
    let rows = sqlx::query_as(
        "SELECT u.variant_id, l.id AS lot_id, l.code AS lot_code, l.expires_on,
                s.id AS store_id, s.name AS store_name, count(*) AS units,
                count(sales_unit_held_until(u.id, $2)) AS reserved_units,
                sum(u.cost_cents)::bigint AS cost_cents
         FROM units u
         JOIN lots l ON l.tenant_id = u.tenant_id AND l.id = u.lot_id
         JOIN stores s ON s.tenant_id = u.tenant_id AND s.id = u.store_id
         WHERE u.status = 'in_stock' AND l.expires_on <= $1
           AND ($3::uuid IS NULL OR u.store_id = $3)
         GROUP BY u.variant_id, l.id, s.id",
    )
    .bind(until)
    .bind(at)
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct ValueRow {
    pub variant_id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    /// On its way to the store.
    pub moving: bool,
    /// The lot's expiry is before today.
    pub expired: bool,
    /// The store's price for the variant, if it has its own.
    pub price_override: Option<i64>,
    pub units: i64,
    pub cost_cents: CostCents,
}

/// Units in stock or in transit per variant and store. In transit counts for
/// the destination, when the caller can access it (the `stores` join is
/// under the store policy).
pub(crate) async fn stock_value(
    conn: &mut PgConnection,
    today: Date,
    store: Option<Uuid>,
) -> Inventory<Vec<ValueRow>> {
    let rows = sqlx::query_as(
        "WITH placed AS (
           SELECT u.variant_id, u.lot_id, u.cost_cents, u.store_id, false AS moving
           FROM units u WHERE u.status = 'in_stock'
           UNION ALL
           SELECT u.variant_id, u.lot_id, u.cost_cents, t.to_store_id, true
           FROM units u JOIN transfers t ON t.id = u.transfer_id
           WHERE u.status = 'in_transit')
         SELECT p.variant_id, s.id AS store_id, s.name AS store_name, p.moving,
                coalesce(l.expires_on < $1, false) AS expired,
                sp.sale_price_cents AS price_override,
                count(*) AS units, sum(p.cost_cents)::bigint AS cost_cents
         FROM placed p
         JOIN stores s ON s.id = p.store_id
         JOIN lots l ON l.id = p.lot_id
         LEFT JOIN store_prices sp ON sp.store_id = s.id AND sp.variant_id = p.variant_id
         WHERE $2::uuid IS NULL OR s.id = $2
         GROUP BY p.variant_id, s.id, s.name, p.moving, expired, sp.sale_price_cents",
    )
    .bind(today)
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LossRow {
    pub reason: String,
    pub units: i64,
    pub cost_cents: CostCents,
}

/// Units written off in the period by reason (reasons with none are absent),
/// by the day of the write-off: `judged_at` is the API clock's instant, and
/// rows from before it existed (0027) have only `created_at`.
pub(crate) async fn written_off(
    conn: &mut PgConnection,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Inventory<Vec<LossRow>> {
    let rows = sqlx::query_as(
        "SELECT w.reason, count(*) AS units, sum(u.cost_cents)::bigint AS cost_cents
         FROM write_offs w
         JOIN units u ON u.tenant_id = w.tenant_id AND u.write_off_id = w.id
         WHERE inventory_local_date(coalesce(w.judged_at, w.created_at)) BETWEEN $1 AND $2
           AND ($3::uuid IS NULL OR w.store_id = $3)
         GROUP BY w.reason",
    )
    .bind(period.from())
    .bind(period.to())
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
