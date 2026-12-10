//! Stock counts: units in stock, grouped (migration 0014), and units in
//! transit by destination (0015). Every query runs under the store and
//! transfer policies, so counts only ever include the caller's stores.

use catalog::ProductVariants;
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
    pub in_transit: i64,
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
                 WHERE u.store_id = s.id AND u.variant_id = $1 AND u.status = 'in_stock') AS in_stock,
                (SELECT count(*) FROM units u JOIN transfers t ON t.id = u.transfer_id
                 WHERE t.to_store_id = s.id AND u.variant_id = $1 AND u.status = 'in_transit') AS in_transit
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
    /// On their way to this store.
    pub in_transit: i64,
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

/// In-stock and incoming counts and the earliest expiry in stock, per
/// (variant, store). Units in transit count for their destination, when
/// the caller can access it (the `stores` join is under the store policy).
pub(crate) async fn overview(
    conn: &mut PgConnection,
    filter: &OverviewFilter<'_>,
) -> Inventory<Vec<OverviewRow>> {
    let rows = sqlx::query_as(
        "WITH placed AS (
           SELECT u.variant_id, u.lot_id, u.store_id, false AS moving
           FROM units u WHERE u.status = 'in_stock'
           UNION ALL
           SELECT u.variant_id, u.lot_id, t.to_store_id, true
           FROM units u JOIN transfers t ON t.id = u.transfer_id
           JOIN stores s ON s.id = t.to_store_id
           WHERE u.status = 'in_transit'),
         stock AS (
           SELECT p.variant_id, p.store_id,
                  count(*) FILTER (WHERE NOT p.moving) AS in_stock,
                  count(*) FILTER (WHERE p.moving) AS in_transit,
                  min(l.expires_on) FILTER (WHERE NOT p.moving) AS next_expiry
           FROM placed p JOIN lots l ON l.id = p.lot_id
           WHERE ($1::uuid IS NULL OR p.store_id = $1)
             AND ($2::uuid[] IS NULL OR p.variant_id = ANY($2))
           GROUP BY p.variant_id, p.store_id)
         SELECT variant_id, store_id, in_stock, in_transit, next_expiry FROM stock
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

#[derive(sqlx::FromRow)]
pub(crate) struct ProductStockRow {
    pub product_id: Uuid,
    pub in_stock: i64,
    pub lots: i64,
}

/// Units in stock (expired included) and their distinct lots, per product,
/// in the caller's stores (store policy), only `store`'s when given;
/// products with none are absent.
pub(crate) async fn units_by_product(
    conn: &mut PgConnection,
    products: &[ProductVariants],
    store: Option<Uuid>,
) -> Inventory<Vec<ProductStockRow>> {
    let (variants, owners): (Vec<Uuid>, Vec<Uuid>) = products
        .iter()
        .flat_map(|p| p.variant_ids.iter().map(|v| (*v, p.product_id)))
        .unzip();
    let rows = sqlx::query_as(
        "SELECT m.product_id, count(*) AS in_stock, count(DISTINCT u.lot_id) AS lots
         FROM unnest($1::uuid[], $2::uuid[]) AS m(variant_id, product_id)
         JOIN units u ON u.variant_id = m.variant_id
         WHERE u.status = 'in_stock' AND ($3::uuid IS NULL OR u.store_id = $3)
         GROUP BY m.product_id",
    )
    .bind(&variants)
    .bind(&owners)
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
