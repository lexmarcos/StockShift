//! The newest recorded cost per variant (inventory_last_costs, migration
//! 0028): company-wide, whatever stores the caller can access.

use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Inventory;

#[derive(sqlx::FromRow)]
pub(crate) struct LastCostRow {
    pub variant_id: Uuid,
    pub unit_cost_cents: CostCents,
}

/// One row per variant of `variants` that some entry of the company
/// recorded; the others are absent.
pub(crate) async fn last_costs(
    conn: &mut PgConnection,
    variants: &[Uuid],
) -> Inventory<Vec<LastCostRow>> {
    let rows =
        sqlx::query_as("SELECT variant_id, unit_cost_cents FROM inventory_last_costs($1::uuid[])")
            .bind(variants)
            .fetch_all(conn)
            .await?;
    Ok(rows)
}
