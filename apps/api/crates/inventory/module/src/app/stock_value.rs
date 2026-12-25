//! What the stock is worth now, at cost and at today's prices, by store and
//! by brand. Expired units and units in transit are counted apart from what
//! can be sold.

use std::collections::BTreeMap;

use catalog::NamedRef;
use platform::auth::cost::{CostCents, CostSight};
use uuid::Uuid;

use super::error::Inventory;
use super::refs::Variants;
use super::report_views::{BrandWorth, StockValue, StockWorth, StoreWorth, UnitsWorth};
use super::views::StoreRef;
use super::{InventoryDeps, ReportProof, begin_report};
use crate::infra::report_reads::{self as reads, ValueRow};

pub(crate) async fn stock_value(
    deps: &InventoryDeps,
    proof: &ReportProof,
    store: Option<Uuid>,
) -> Inventory<StockValue> {
    let sight = CostSight::of(proof.context());
    let (mut tx, today) = begin_report(deps, proof, store).await?;
    let rows = reads::stock_value(tx.conn(), today, store).await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.variant_id).collect();
    let variants = Variants::load(&mut tx, &ids).await?;
    tx.commit().await?;
    let mut sums = Sums::default();
    for row in &rows {
        sums.add(row, &variants)?;
    }
    Ok(sums.view(sight))
}

#[derive(Default)]
struct Worth {
    units: i64,
    cost: CostCents,
    price_cents: i64,
    unpriced_units: i64,
}

impl Worth {
    fn add(&mut self, row: &ValueRow, price: i64) {
        self.units += row.units;
        self.cost = self.cost.plus(row.cost_cents);
        self.price_cents = self
            .price_cents
            .saturating_add(price.saturating_mul(row.units));
        if price == 0 {
            self.unpriced_units += row.units;
        }
    }

    fn view(&self, sight: CostSight) -> UnitsWorth {
        UnitsWorth {
            units: self.units,
            cost_cents: sight.show(self.cost),
            price_cents: self.price_cents,
            unpriced_units: self.unpriced_units,
        }
    }
}

#[derive(Default)]
struct Split {
    sellable: Worth,
    expired: Worth,
    in_transit: Worth,
}

impl Split {
    fn add(&mut self, row: &ValueRow, price: i64) {
        let part = match (row.moving, row.expired) {
            (true, _) => &mut self.in_transit,
            (false, true) => &mut self.expired,
            (false, false) => &mut self.sellable,
        };
        part.add(row, price);
    }

    fn view(&self, sight: CostSight) -> StockWorth {
        StockWorth {
            sellable: self.sellable.view(sight),
            expired: self.expired.view(sight),
            in_transit: self.in_transit.view(sight),
        }
    }
}

/// By name whatever its case, no brand last: the order says nothing of the
/// costs.
type BrandKey = (bool, String, Option<Uuid>);

#[derive(Default)]
struct Sums {
    total: Split,
    stores: BTreeMap<(String, Uuid), (StoreRef, Split)>,
    brands: BTreeMap<BrandKey, (Option<NamedRef>, Split)>,
}

impl Sums {
    fn add(&mut self, row: &ValueRow, variants: &Variants) -> Inventory<()> {
        let facts = variants.facts(row.variant_id)?;
        let price = row.price_override.unwrap_or(facts.sale_price_cents);
        self.total.add(row, price);
        let store = StoreRef {
            id: row.store_id,
            name: row.store_name.clone(),
        };
        self.stores
            .entry((store.name.to_lowercase(), store.id))
            .or_insert_with(|| (store, Split::default()))
            .1
            .add(row, price);
        let brand = facts.reference.product.brand.clone();
        self.brands
            .entry(brand_key(brand.as_ref()))
            .or_insert_with(|| (brand, Split::default()))
            .1
            .add(row, price);
        Ok(())
    }

    fn view(self, sight: CostSight) -> StockValue {
        let stores = self.stores.into_values().map(|(store, split)| StoreWorth {
            store,
            worth: split.view(sight),
        });
        let brands = self.brands.into_values().map(|(brand, split)| BrandWorth {
            brand,
            worth: split.view(sight),
        });
        StockValue {
            total: self.total.view(sight),
            by_store: stores.collect(),
            by_brand: brands.collect(),
        }
    }
}

fn brand_key(brand: Option<&NamedRef>) -> BrandKey {
    match brand {
        Some(brand) => (false, brand.name.to_lowercase(), Some(brand.id)),
        None => (true, String::new(), None),
    }
}
