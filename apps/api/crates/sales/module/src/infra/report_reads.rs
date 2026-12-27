//! What the sales reports add up (migrations 0021, 0024, 0033, 0035), by
//! business date and inside the caller's stores (row security); `store`
//! narrows it to one. A cancelled sale counts in nothing sold.

use kernel::DatePeriod;
use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use time::Date;
use uuid::Uuid;

use crate::app::error::Sales;

#[derive(sqlx::FromRow)]
pub(crate) struct SoldRow {
    pub sold_cents: i64,
    pub sale_count: i64,
    pub cancelled_count: i64,
    /// What the units of the sales counted in `sold_cents` cost.
    pub cost_cents: CostCents,
}

/// Sales made in the period.
pub(crate) async fn sold(
    conn: &mut PgConnection,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Sales<SoldRow> {
    let row = sqlx::query_as(
        "SELECT coalesce(sum(s.total_cents) FILTER (WHERE s.status = 'completed'), 0)::bigint
                  AS sold_cents,
                count(*) FILTER (WHERE s.status = 'completed') AS sale_count,
                count(*) FILTER (WHERE s.status = 'cancelled') AS cancelled_count,
                coalesce(sum((SELECT sum(l.unit_cost_cents) FROM sale_lines l
                              WHERE l.tenant_id = s.tenant_id AND l.sale_id = s.id))
                           FILTER (WHERE s.status = 'completed'), 0)::bigint AS cost_cents
         FROM sales s
         WHERE s.sold_on BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR s.store_id = $3)",
    )
    .bind(period.from())
    .bind(period.to())
    .bind(store)
    .fetch_one(conn)
    .await?;
    Ok(row)
}

/// The day of the first sale that still stands.
pub(crate) async fn first_sale_on(
    conn: &mut PgConnection,
    store: Option<Uuid>,
) -> Sales<Option<Date>> {
    let (first,) = sqlx::query_as(
        "SELECT min(sold_on) FROM sales
         WHERE status = 'completed' AND ($1::uuid IS NULL OR store_id = $1)",
    )
    .bind(store)
    .fetch_one(conn)
    .await?;
    Ok(first)
}

#[derive(sqlx::FromRow)]
pub(crate) struct ReceivedRow {
    pub method: String,
    pub from_sales_cents: i64,
    pub from_fiado_cents: i64,
    pub refunded_cents: i64,
}

/// Money that came in and went back in the period, by method (methods with
/// none are absent). Each cent is in one row of one table:
/// - `sale_payments` but fiado: paid with the sale, on its day. Kept when
///   the sale is cancelled later: it did come in. The fiado row is a
///   promise, not money;
/// - `customer_payments`: what customers paid towards fiado, old debts from
///   before the app (0036) included, on the day they
///   did, whole and once (its allocations only say what it settled);
/// - `sale_refunds`: what a cancellation gave back, on its day. They sum to
///   exactly what the sale's rows above received (`sales_received_cents`).
///
/// Card charges and payment links are never read: one that paid a sale is
/// that sale's `sale_payments` row (0025, 0026: at most one each), and one
/// that didn't is money without a sale, listed on its own screens.
pub(crate) async fn received(
    conn: &mut PgConnection,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Sales<Vec<ReceivedRow>> {
    let rows = sqlx::query_as(
        "SELECT method, sum(from_sales)::bigint AS from_sales_cents,
                sum(from_fiado)::bigint AS from_fiado_cents, sum(refunded)::bigint AS refunded_cents
         FROM (
           SELECT p.method, p.store_id, s.sold_on AS on_day,
                  p.amount_cents AS from_sales, 0 AS from_fiado, 0 AS refunded
           FROM sale_payments p JOIN sales s ON s.tenant_id = p.tenant_id AND s.id = p.sale_id
           WHERE p.method <> 'fiado'
           UNION ALL
           SELECT c.method, c.store_id, c.received_on, 0, c.amount_cents, 0
           FROM customer_payments c
           UNION ALL
           SELECT r.method, r.store_id, inventory_local_date(s.cancelled_at), 0, 0, r.amount_cents
           FROM sale_refunds r JOIN sales s ON s.tenant_id = r.tenant_id AND s.id = r.sale_id
         ) AS money
         WHERE on_day BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR store_id = $3)
         GROUP BY method",
    )
    .bind(period.from())
    .bind(period.to())
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct VariantSalesRow {
    pub variant_id: Uuid,
    pub units: i64,
    pub net_cents: i64,
    pub cost_cents: CostCents,
}

/// Units sold in the period per variant, each at its share of its sale's
/// total (`sales_line_net_cents`, 0035; the lines in code order).
pub(crate) async fn sold_by_variant(
    conn: &mut PgConnection,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Sales<Vec<VariantSalesRow>> {
    let rows = sqlx::query_as(
        "SELECT variant_id, count(*) AS units,
                sum(sales_line_net_cents(total_cents, subtotal_cents, until, unit_price_cents))::bigint
                  AS net_cents,
                sum(unit_cost_cents)::bigint AS cost_cents
         FROM (
           SELECT l.variant_id, l.unit_price_cents, l.unit_cost_cents, s.total_cents, s.subtotal_cents,
                  sum(l.unit_price_cents) OVER (PARTITION BY l.sale_id ORDER BY l.code) AS until
           FROM sale_lines l JOIN sales s ON s.tenant_id = l.tenant_id AND s.id = l.sale_id
           WHERE s.status = 'completed' AND s.sold_on BETWEEN $1 AND $2
             AND ($3::uuid IS NULL OR s.store_id = $3)
         ) AS lines
         GROUP BY variant_id",
    )
    .bind(period.from())
    .bind(period.to())
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// ((variant, store), units) sold in the period.
pub(crate) async fn sold_by_store(
    conn: &mut PgConnection,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Sales<Vec<((Uuid, Uuid), i64)>> {
    let rows: Vec<(Uuid, Uuid, i64)> = sqlx::query_as(
        "SELECT l.variant_id, s.store_id, count(*)
         FROM sale_lines l JOIN sales s ON s.tenant_id = l.tenant_id AND s.id = l.sale_id
         WHERE s.status = 'completed' AND s.sold_on BETWEEN $1 AND $2
           AND ($3::uuid IS NULL OR s.store_id = $3)
         GROUP BY l.variant_id, s.store_id",
    )
    .bind(period.from())
    .bind(period.to())
    .bind(store)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(variant, store, units)| ((variant, store), units))
        .collect())
}
