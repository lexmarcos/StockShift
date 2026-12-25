//! Units as a sale sees them, and the sell / return_sale changes
//! (migrations 0014, 0021–0022, 0027).

use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Inventory;

#[derive(sqlx::FromRow)]
pub(crate) struct SaleUnitRow {
    pub id: Uuid,
    pub code: String,
    pub status: String,
    pub store_id: Option<Uuid>,
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub lot_code: Option<String>,
    pub expires_on: Option<Date>,
    pub expired: bool,
    /// `store`'s override for the unit's variant, if any.
    pub price_override: Option<i64>,
    pub cost_cents: CostCents,
    /// Reserved by a payment link until then, as of the sale's instant.
    pub held_until: Option<OffsetDateTime>,
}

/// The visible units with these codes, in code order, priced for `store`;
/// `expired` judged on `on`, the day of the sale, and reservations at `at`.
pub(crate) async fn sale_units(
    conn: &mut PgConnection,
    codes: &[String],
    store: Uuid,
    (at, on): (OffsetDateTime, Date),
) -> Inventory<Vec<SaleUnitRow>> {
    let rows = sqlx::query_as(
        "SELECT u.id, u.code, u.status, u.store_id, u.variant_id, u.lot_id, l.code AS lot_code,
                l.expires_on, coalesce(l.expires_on < $4, false) AS expired,
                sp.sale_price_cents AS price_override, u.cost_cents,
                sales_unit_held_until(u.id, $3) AS held_until
         FROM units u
         JOIN lots l ON l.tenant_id = u.tenant_id AND l.id = u.lot_id
         LEFT JOIN store_prices sp ON sp.store_id = $2 AND sp.variant_id = u.variant_id
         WHERE u.code = ANY($1) ORDER BY u.code",
    )
    .bind(codes)
    .bind(store)
    .bind(at)
    .bind(on)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// The sell change; the unit guard refuses anything not in stock in the
/// sale's store, expired on the sale's date, reserved by a payment link, or
/// into a sale that isn't live. The same function sells a paid link's units.
pub(crate) async fn sell(
    conn: &mut PgConnection,
    sale: Uuid,
    units: &[Uuid],
) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT inventory_sell_units($1, $2)")
        .bind(sale)
        .bind(units)
        .execute(conn)
        .await?;
    Ok(())
}

/// Locks the units `sale` sold, in code order: (id, code).
pub(crate) async fn lock_sold(
    conn: &mut PgConnection,
    sale: Uuid,
) -> Inventory<Vec<(Uuid, String)>> {
    let rows = sqlx::query_as(
        "SELECT id, code FROM units WHERE sale_id = $1 ORDER BY code FOR NO KEY UPDATE",
    )
    .bind(sale)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// The return_sale change: back in stock in the same store. The unit guard
/// requires the sale to be cancelled (in this transaction).
pub(crate) async fn unsell(conn: &mut PgConnection, units: &[Uuid]) -> Inventory<()> {
    sqlx::query("UPDATE units SET status = 'in_stock', sale_id = NULL WHERE id = ANY($1)")
        .bind(units)
        .execute(conn)
        .await?;
    Ok(())
}

/// (id, code, expiry) of the lots among `ids`.
pub(crate) async fn lots(
    conn: &mut PgConnection,
    ids: &[Uuid],
) -> Inventory<Vec<(Uuid, Option<String>, Option<Date>)>> {
    let rows = sqlx::query_as("SELECT id, code, expires_on FROM lots WHERE id = ANY($1)")
        .bind(ids)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}
