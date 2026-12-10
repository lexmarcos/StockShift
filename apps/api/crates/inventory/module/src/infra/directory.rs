//! The company's store directory (inventory_store_directory, migration
//! 0015): every store's id and name, whatever the caller can access.

use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Inventory;
use crate::app::views::StoreRef;

/// Active stores of the company, by name: where a transfer may go.
pub(crate) async fn active_stores(conn: &mut PgConnection) -> Inventory<Vec<StoreRef>> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, name FROM inventory_store_directory() WHERE NOT archived
         ORDER BY lower(name), name, id",
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name)| StoreRef { id, name })
        .collect())
}

/// The store with `id` in the caller's company, accessible or not.
pub(crate) async fn store(conn: &mut PgConnection, id: Uuid) -> Inventory<Option<StoreRef>> {
    let row: Option<(Uuid, String)> =
        sqlx::query_as("SELECT id, name FROM inventory_store_directory() WHERE id = $1")
            .bind(id)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id, name)| StoreRef { id, name }))
}
