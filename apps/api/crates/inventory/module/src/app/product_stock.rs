//! Stock per product for the product list: units in stock and their lots
//! in the caller's stores (or one of them: the web app's current store), a
//! whole page of products in one request.
//!
//! The product → variants map comes from the catalog's lib.rs inside the
//! same transaction (never its tables). Every variant counts, archived ones
//! included: an archived size can still sit on the shelf, and the list
//! answers "how much of this product do I have".

use std::collections::{HashMap, HashSet};

use catalog::ProductVariants;
use platform::auth::AuthContext;
use uuid::Uuid;

use super::error::Inventory;
use super::id_list::parse_id_list;
use super::views::ProductStock;
use super::{InventoryDeps, begin};
use crate::infra::stock::{self, ProductStockRow};

/// At most this many ids per `product_ids` query: the catalog's largest
/// product page (`limit` 1..100).
pub(crate) const MAX_STOCK_PRODUCTS: usize = 100;

/// `product_ids=a,b,c` → ids (1..=100, each a UUID).
pub(crate) fn parse_product_ids(raw: &str) -> Inventory<Vec<Uuid>> {
    parse_id_list("product_ids", raw, MAX_STOCK_PRODUCTS)
}

/// One entry per requested product of the caller's company, in the order
/// asked (repeats once); unknown and other companies' ids are absent.
/// `store` narrows the count to one store; the store policy still applies,
/// so a store the caller can't access counts nothing.
pub(crate) async fn product_stock(
    deps: &InventoryDeps,
    auth: &AuthContext,
    ids: &[Uuid],
    store: Option<Uuid>,
) -> Inventory<Vec<ProductStock>> {
    let mut tx = begin(deps, auth).await?;
    let products = catalog::product_variants(&mut tx, ids).await?;
    let rows = stock::units_by_product(tx.conn(), &products, store).await?;
    tx.commit().await?;
    Ok(in_request_order(ids, &products, rows))
}

/// Products without a unit in stock (no row) answer zeros.
fn in_request_order(
    ids: &[Uuid],
    products: &[ProductVariants],
    rows: Vec<ProductStockRow>,
) -> Vec<ProductStock> {
    let visible: HashSet<Uuid> = products.iter().map(|p| p.product_id).collect();
    let counts: HashMap<Uuid, (i64, i64)> = rows
        .into_iter()
        .map(|row| (row.product_id, (row.in_stock, row.lots)))
        .collect();
    let mut answered = HashSet::new();
    ids.iter()
        .filter(|id| visible.contains(id) && answered.insert(**id))
        .map(|id| {
            let (in_stock, lots) = counts.get(id).copied().unwrap_or((0, 0));
            ProductStock {
                product_id: *id,
                in_stock,
                lots,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn product(id: Uuid) -> ProductVariants {
        ProductVariants {
            product_id: id,
            variant_ids: vec![Uuid::now_v7()],
        }
    }

    #[test]
    fn answers_visible_products_once_in_the_order_asked_with_zeros() {
        let (a, b, unknown) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let rows = vec![ProductStockRow {
            product_id: b,
            in_stock: 5,
            lots: 2,
        }];
        let answer = in_request_order(&[b, unknown, a, b], &[product(a), product(b)], rows);
        let summary: Vec<(Uuid, i64, i64)> = answer
            .iter()
            .map(|s| (s.product_id, s.in_stock, s.lots))
            .collect();
        assert_eq!(summary, [(b, 5, 2), (a, 0, 0)]);
    }
}
