//! store_prices (history written by a trigger, migration 0013).

use std::collections::HashMap;

use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Inventory;

/// The store's overrides among `variants`.
pub(crate) async fn overrides(
    conn: &mut PgConnection,
    store: Uuid,
    variants: &[Uuid],
) -> Inventory<HashMap<Uuid, i64>> {
    let rows: Vec<(Uuid, i64)> = sqlx::query_as(
        "SELECT variant_id, sale_price_cents FROM store_prices
         WHERE store_id = $1 AND variant_id = ANY($2)",
    )
    .bind(store)
    .bind(variants)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

pub(crate) async fn set(
    conn: &mut PgConnection,
    store: Uuid,
    variant: Uuid,
    cents: i64,
) -> Inventory<()> {
    sqlx::query(
        "INSERT INTO store_prices (tenant_id, store_id, variant_id, sale_price_cents)
         VALUES (current_tenant_id(), $1, $2, $3)
         ON CONFLICT (store_id, variant_id)
         DO UPDATE SET sale_price_cents = EXCLUDED.sale_price_cents, updated_at = now()",
    )
    .bind(store)
    .bind(variant)
    .bind(cents)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) async fn remove(conn: &mut PgConnection, store: Uuid, variant: Uuid) -> Inventory<()> {
    sqlx::query("DELETE FROM store_prices WHERE store_id = $1 AND variant_id = $2")
        .bind(store)
        .bind(variant)
        .execute(conn)
        .await?;
    Ok(())
}
