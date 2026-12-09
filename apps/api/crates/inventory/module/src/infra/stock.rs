//! Stock counts: units in stock, grouped (migration 0014). Every query runs
//! under the store policy, so counts only ever include the caller's stores.

use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

#[derive(sqlx::FromRow)]
pub(crate) struct StoreStockRow {
    pub store_id: Uuid,
    pub store_name: String,
    pub price_override: Option<i64>,
    pub in_stock: i64,
}

/// Active visible stores, plus archived ones still holding this variant
/// (none can, by the archive rule, but a view shouldn't hide stock).
pub(crate) async fn stores_for_variant(
    conn: &mut PgConnection,
    variant: Uuid,
) -> Inventory<Vec<StoreStockRow>> {
    let rows = sqlx::query_as(
        "SELECT s.id AS store_id, s.name AS store_name, sp.sale_price_cents AS price_override,
                (SELECT count(*) FROM units u
                 WHERE u.store_id = s.id AND u.variant_id = $1 AND u.status = 'in_stock') AS in_stock
         FROM stores s
         LEFT JOIN store_prices sp ON sp.store_id = s.id AND sp.variant_id = $1
         WHERE NOT s.archived OR EXISTS (SELECT 1 FROM units u
               WHERE u.store_id = s.id AND u.variant_id = $1 AND u.status = 'in_stock')
         ORDER BY lower(s.name), s.name, s.id",
    )
    .bind(variant)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LotStockRow {
    pub store_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Option<Date>,
    pub in_stock: i64,
    pub expired: bool,
}

/// In-stock lots of `variant` per visible store, by expiry (none last).
pub(crate) async fn lots_for_variant(
    conn: &mut PgConnection,
    variant: Uuid,
    now: OffsetDateTime,
) -> Inventory<Vec<LotStockRow>> {
    let rows = sqlx::query_as(
        "SELECT u.store_id, l.id AS lot_id, l.code AS lot_code, l.expires_on, count(*) AS in_stock,
                coalesce(l.expires_on < inventory_local_date($2), false) AS expired
         FROM units u JOIN lots l ON l.tenant_id = u.tenant_id AND l.id = u.lot_id
         WHERE u.variant_id = $1 AND u.status = 'in_stock'
         GROUP BY u.store_id, l.id
         ORDER BY l.expires_on NULLS LAST, l.code NULLS LAST, l.id",
    )
    .bind(variant)
    .bind(now)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct OverviewRow {
    pub variant_id: Uuid,
    pub store_id: Uuid,
    pub in_stock: i64,
    pub next_expiry: Option<Date>,
}

pub(crate) struct OverviewFilter<'a> {
    pub store: Option<Uuid>,
    /// Only these variants (a search), when given.
    pub variants: Option<&'a [Uuid]>,
    /// Only variants with a unit in stock expiring by today + N days
    /// (expired included).
    pub expiring_within_days: Option<i32>,
    pub now: OffsetDateTime,
}

/// In-stock counts and earliest expiry per (variant, store).
pub(crate) async fn overview(
    conn: &mut PgConnection,
    filter: &OverviewFilter<'_>,
) -> Inventory<Vec<OverviewRow>> {
    let rows = sqlx::query_as(
        "WITH stock AS (
           SELECT u.variant_id, u.store_id, count(*) AS in_stock, min(l.expires_on) AS next_expiry
           FROM units u JOIN lots l ON l.tenant_id = u.tenant_id AND l.id = u.lot_id
           WHERE u.status = 'in_stock'
             AND ($1::uuid IS NULL OR u.store_id = $1)
             AND ($2::uuid[] IS NULL OR u.variant_id = ANY($2))
           GROUP BY u.variant_id, u.store_id)
         SELECT variant_id, store_id, in_stock, next_expiry FROM stock
         WHERE $3::integer IS NULL OR variant_id IN (
           SELECT variant_id FROM stock WHERE next_expiry <= inventory_local_date($4) + $3)",
    )
    .bind(filter.store)
    .bind(filter.variants)
    .bind(filter.expiring_within_days)
    .bind(filter.now)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
