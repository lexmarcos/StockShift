//! Stock views: one variant across the caller's stores, and the overview
//! of every variant in stock (search, expiring filter, keyset pages).

use std::collections::BTreeMap;

use platform::auth::AuthContext;
use time::Date;
use uuid::Uuid;

use super::cursor::{self, PAGE_SIZE};
use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::stores::require_store;
use super::views::{
    Lot, LotStock, OverviewItem, OverviewPage, StoreCount, StoreRef, StoreStock, VariantStock,
    calendar_date,
};
use super::{InventoryDeps, begin};
use crate::infra::stock::{self, LotStockRow, OverviewFilter, OverviewRow, StoreStockRow};

/// `expiring_within_days` accepts 0 (today) up to ten years.
pub(crate) const MAX_EXPIRING_DAYS: i32 = 3650;

pub(crate) async fn variant_stock(
    deps: &InventoryDeps,
    auth: &AuthContext,
    variant: Uuid,
) -> Inventory<VariantStock> {
    let mut tx = begin(deps, auth).await?;
    let variants = Variants::load_all(&mut tx, &[variant]).await?;
    let stores = stock::stores_for_variant(tx.conn(), variant).await?;
    let lots = stock::lots_for_variant(tx.conn(), variant, deps.clock.now()).await?;
    tx.commit().await?;
    let facts = variants.facts(variant)?;
    let stores = stores
        .into_iter()
        .map(|row| store_stock(row, facts.sale_price_cents, &lots))
        .collect();
    Ok(VariantStock {
        variant: facts.reference.clone(),
        stores,
    })
}

fn store_stock(row: StoreStockRow, default_price: i64, lots: &[LotStockRow]) -> StoreStock {
    let lots = lots
        .iter()
        .filter(|lot| lot.store_id == row.store_id)
        .map(|lot| LotStock {
            lot: Lot {
                id: lot.lot_id,
                code: lot.lot_code.clone(),
                expires_on: lot.expires_on,
            },
            in_stock: lot.in_stock,
            expired: lot.expired,
        })
        .collect();
    StoreStock {
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        sale_price_cents: row.price_override.unwrap_or(default_price),
        overridden: row.price_override.is_some(),
        in_stock: row.in_stock,
        in_transit: row.in_transit,
        lots,
    }
}

pub(crate) struct OverviewQuery<'a> {
    pub store_id: Option<Uuid>,
    pub search: Option<&'a str>,
    pub expiring_within_days: Option<i32>,
    pub cursor: Option<&'a str>,
}

/// Sort key: (next expiry as `YYYY-MM-DD` when filtering by expiry, else
/// empty; the catalog's sort key; variant id). Strings compare like dates.
type OverviewKey = (String, String, Uuid);

pub(crate) async fn overview(
    deps: &InventoryDeps,
    auth: &AuthContext,
    query: OverviewQuery<'_>,
) -> Inventory<OverviewPage> {
    let days = expiring_days(query.expiring_within_days)?;
    let after: Option<OverviewKey> = cursor::decode(query.cursor)?;
    let mut tx = begin(deps, auth).await?;
    if let Some(store) = query.store_id {
        require_store(tx.conn(), store).await?;
    }
    let matching = catalog::search_variant_ids(&mut tx, query.search).await?;
    let filter = OverviewFilter {
        store: query.store_id,
        variants: matching.as_deref(),
        expiring_within_days: days,
        now: deps.clock.now(),
    };
    let rows = stock::overview(tx.conn(), &filter).await?;
    let grouped = group_by_variant(rows);
    let ids: Vec<Uuid> = grouped.keys().copied().collect();
    let variants = Variants::load(&mut tx, &ids).await?;
    tx.commit().await?;
    let mut keyed = grouped
        .into_values()
        .map(|item| Ok((overview_key(&item, &variants, days.is_some())?, item)))
        .collect::<Inventory<Vec<(OverviewKey, Pending)>>>()?;
    keyed.sort_by(|a, b| a.0.cmp(&b.0));
    keyed.retain(|(key, _)| after.as_ref().is_none_or(|after| key > after));
    keyed.truncate(PAGE_SIZE + 1);
    let (page, next_cursor) = cursor::page(keyed, |(key, _)| key.clone());
    let items = page
        .into_iter()
        .map(|(_, item)| item.into_view(&variants))
        .collect::<Inventory<_>>()?;
    Ok(OverviewPage { items, next_cursor })
}

fn expiring_days(raw: Option<i32>) -> Inventory<Option<i32>> {
    match raw {
        Some(days) if !(0..=MAX_EXPIRING_DAYS).contains(&days) => Err(InventoryError::Invalid(
            format!("expiring_within_days must be between 0 and {MAX_EXPIRING_DAYS}, got {days}"),
        )),
        other => Ok(other),
    }
}

/// One variant's rows, merged.
struct Pending {
    variant_id: Uuid,
    in_stock: i64,
    in_transit: i64,
    next_expiry: Option<Date>,
    /// (store, in stock, in transit to it)
    stores: Vec<(Uuid, i64, i64)>,
}

impl Pending {
    fn into_view(self, variants: &Variants) -> Inventory<OverviewItem> {
        let stores = self
            .stores
            .into_iter()
            .map(|(store_id, in_stock, in_transit)| StoreCount {
                store_id,
                in_stock,
                in_transit,
            });
        Ok(OverviewItem {
            variant: variants.reference(self.variant_id)?,
            in_stock: self.in_stock,
            in_transit: self.in_transit,
            next_expiry: self.next_expiry,
            stores: stores.collect(),
        })
    }
}

fn group_by_variant(rows: Vec<OverviewRow>) -> BTreeMap<Uuid, Pending> {
    let mut grouped: BTreeMap<Uuid, Pending> = BTreeMap::new();
    for row in rows {
        let entry = grouped.entry(row.variant_id).or_insert_with(|| Pending {
            variant_id: row.variant_id,
            in_stock: 0,
            in_transit: 0,
            next_expiry: None,
            stores: Vec::new(),
        });
        entry.in_stock += row.in_stock;
        entry.in_transit += row.in_transit;
        entry.next_expiry = earliest(entry.next_expiry, row.next_expiry);
        entry
            .stores
            .push((row.store_id, row.in_stock, row.in_transit));
    }
    grouped
}

fn earliest(a: Option<Date>, b: Option<Date>) -> Option<Date> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

fn overview_key(item: &Pending, variants: &Variants, by_expiry: bool) -> Inventory<OverviewKey> {
    let expiry = match item.next_expiry {
        Some(date) if by_expiry => calendar_date::format(date),
        _ => String::new(),
    };
    Ok((
        expiry,
        variants.facts(item.variant_id)?.sort_key.clone(),
        item.variant_id,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expiring_days_are_bounded() {
        assert_eq!(expiring_days(Some(0)).unwrap(), Some(0));
        assert_eq!(
            expiring_days(Some(MAX_EXPIRING_DAYS)).unwrap(),
            Some(MAX_EXPIRING_DAYS)
        );
        assert!(expiring_days(Some(-1)).is_err());
        assert!(expiring_days(Some(MAX_EXPIRING_DAYS + 1)).is_err());
    }

    #[test]
    fn the_earliest_date_wins_and_none_is_ignored() {
        let a = Date::from_calendar_date(2027, time::Month::March, 1).unwrap();
        let b = Date::from_calendar_date(2027, time::Month::January, 1).unwrap();
        assert_eq!(earliest(Some(a), Some(b)), Some(b));
        assert_eq!(earliest(None, Some(a)), Some(a));
        assert_eq!(earliest(None, None), None);
    }
}
