//! What a store has left to sell of a variant, for the sales module's
//! running-low report: only inventory reads stock, inside the caller's
//! `TenantTx`.

use std::collections::HashMap;

use platform::db::TenantTx;
use time::Date;
use uuid::Uuid;

use super::selling::SellingError;
use super::views::StoreRef;
use crate::infra::shelf_stock;

/// One variant in one active store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShelfStock {
    pub variant_id: Uuid,
    pub store: StoreRef,
    /// In stock and not expired on the day asked; units a payment link
    /// reserves are still there and count.
    pub available: i64,
    /// On their way to the store.
    pub incoming: i64,
}

/// The stock of each (variant, store) of `wanted`, zeros included, by that
/// pair. Archived stores and ones the caller can't access are absent.
///
/// ```ignore
/// let left = inventory::shelf_stock(&mut tx, &[(variant, store)], today).await?;
/// let units = left.get(&(variant, store)).map(|shelf| shelf.available + shelf.incoming);
/// ```
pub async fn shelf_stock(
    tx: &mut TenantTx,
    wanted: &[(Uuid, Uuid)],
    today: Date,
) -> Result<HashMap<(Uuid, Uuid), ShelfStock>, SellingError> {
    let rows = shelf_stock::of_pairs(tx.conn(), wanted, today).await?;
    Ok(rows
        .into_iter()
        .map(|shelf| ((shelf.variant_id, shelf.store.id), shelf))
        .collect())
}
