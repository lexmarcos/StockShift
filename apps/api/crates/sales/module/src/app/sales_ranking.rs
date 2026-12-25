//! What was sold in a period, by brand and by product. Each unit counts at
//! its share of its sale's total, so either ranking adds up to the sales'
//! totals and its profit to their profit. Names are the catalog's today.
//!
//! Ordering by profit would tell the order of the profits, so it takes the
//! proof that the caller sees costs ([`SeenCosts`]): there is no other way to
//! read a cost as a number.

use std::cmp::Reverse;
use std::collections::BTreeMap;

use catalog::NamedRef;
use kernel::DatePeriod;
use platform::auth::cost::{CostCents, CostSight, SeenCosts};
use platform::cursor::{self, InvalidCursor};
use platform::db::TenantTx;
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::report_views::{
    BrandSales, ProductSales, SalesByBrand, SalesByProduct, SalesOrder, SoldTotals,
};
use super::variants::Variants;
use super::{PAGE_SIZE, ReportProof, SalesDeps, begin_report};
use crate::infra::report_reads::{self as reads, VariantSalesRow};

/// What a ranking adds up.
#[derive(Debug, Clone, Copy)]
pub(crate) struct RankingQuery {
    pub period: DatePeriod,
    pub store: Option<Uuid>,
    pub order: SalesOrder,
}

/// `SalesOrder`, once the caller may see what it orders by.
#[derive(Debug, Clone, Copy)]
enum Ranking {
    Net,
    Units,
    Profit(SeenCosts),
}

impl Ranking {
    /// By profit only with `costs.view` (403), even with nothing sold.
    fn allowed(order: SalesOrder, sight: CostSight) -> Sales<Self> {
        Ok(match order {
            SalesOrder::Net => Self::Net,
            SalesOrder::Units => Self::Units,
            SalesOrder::Profit => Self::Profit(sight.seen().ok_or(SalesError::CostsHidden)?),
        })
    }

    fn value(self, tally: &Tally) -> i64 {
        match self {
            Self::Net => tally.net_cents,
            Self::Units => tally.units,
            Self::Profit(seen) => seen.cents(tally.profit()),
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct Tally {
    units: i64,
    net_cents: i64,
    cost: CostCents,
}

impl Tally {
    fn of(row: &VariantSalesRow) -> Self {
        Self {
            units: row.units,
            net_cents: row.net_cents,
            cost: row.cost_cents,
        }
    }

    fn plus(self, other: Self) -> Self {
        Self {
            units: self.units + other.units,
            net_cents: self.net_cents + other.net_cents,
            cost: self.cost.plus(other.cost),
        }
    }

    fn profit(&self) -> CostCents {
        let net = self.net_cents;
        self.cost.derive(|cost| net.saturating_sub(cost))
    }

    fn view(&self, sight: CostSight) -> SoldTotals {
        SoldTotals {
            units: self.units,
            net_cents: self.net_cents,
            profit_cents: sight.show(self.profit()),
        }
    }
}

fn total(rows: &[VariantSalesRow]) -> Tally {
    rows.iter()
        .map(Tally::of)
        .fold(Tally::default(), Tally::plus)
}

/// The period's sales per variant, and the variants.
async fn sold_variants(
    tx: &mut TenantTx,
    query: RankingQuery,
) -> Sales<(Vec<VariantSalesRow>, Variants)> {
    let rows = reads::sold_by_variant(tx.conn(), query.period, query.store).await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.variant_id).collect();
    Ok((rows, Variants::load(tx, &ids).await?))
}

/// Every brand sold in the period; products without one are one item.
pub(crate) async fn by_brand(
    deps: &SalesDeps,
    proof: &ReportProof,
    query: RankingQuery,
) -> Sales<SalesByBrand> {
    let sight = CostSight::of(proof.context());
    let ranking = Ranking::allowed(query.order, sight)?;
    let (mut tx, _) = begin_report(deps, proof, query.store).await?;
    let (rows, variants) = sold_variants(&mut tx, query).await?;
    tx.commit().await?;
    let mut brands = tally_brands(&rows, &variants)?;
    brands.sort_by_cached_key(|(brand, tally)| {
        // Same value: by name, no brand last.
        let name = brand.as_ref().map(|brand| (brand.name.clone(), brand.id));
        (Reverse(ranking.value(tally)), name.is_none(), name)
    });
    Ok(SalesByBrand {
        total: total(&rows).view(sight),
        items: brands
            .into_iter()
            .map(|(brand, tally)| BrandSales {
                brand,
                sold: tally.view(sight),
            })
            .collect(),
    })
}

fn tally_brands(
    rows: &[VariantSalesRow],
    variants: &Variants,
) -> Sales<Vec<(Option<NamedRef>, Tally)>> {
    let mut brands: BTreeMap<Option<Uuid>, (Option<NamedRef>, Tally)> = BTreeMap::new();
    for row in rows {
        let brand = &variants.facts(row.variant_id)?.reference.product.brand;
        let entry = brands
            .entry(brand.as_ref().map(|brand| brand.id))
            .or_insert_with(|| (brand.clone(), Tally::default()));
        entry.1 = entry.1.plus(Tally::of(row));
    }
    Ok(brands.into_values().collect())
}

/// A page's place: the order it was made for, the value (most first), then
/// the variant's name and id.
type RankKey = (SalesOrder, Reverse<i64>, String, Uuid);

/// One page of the variants sold in the period.
pub(crate) async fn by_product(
    deps: &SalesDeps,
    proof: &ReportProof,
    query: RankingQuery,
    raw_cursor: Option<&str>,
) -> Sales<SalesByProduct> {
    let sight = CostSight::of(proof.context());
    let ranking = Ranking::allowed(query.order, sight)?;
    let after = decode_after(raw_cursor, query.order)?;
    let (mut tx, _) = begin_report(deps, proof, query.store).await?;
    let (rows, variants) = sold_variants(&mut tx, query).await?;
    tx.commit().await?;
    let keyed = rows
        .iter()
        .map(|row| {
            let (tally, facts) = (Tally::of(row), variants.facts(row.variant_id)?);
            let value = Reverse(ranking.value(&tally));
            let key: RankKey = (query.order, value, facts.sort_key.clone(), row.variant_id);
            let item = ProductSales {
                variant: facts.reference.clone(),
                sold: tally.view(sight),
            };
            Ok((key, item))
        })
        .collect::<Sales<Vec<_>>>()?;
    let (items, next_cursor) = cursor::page_sorted(keyed, after.as_ref(), PAGE_SIZE);
    Ok(SalesByProduct {
        total: total(&rows).view(sight),
        items,
        next_cursor,
    })
}

/// A cursor made for another order points nowhere in this one.
fn decode_after(raw: Option<&str>, asked: SalesOrder) -> Sales<Option<RankKey>> {
    let after: Option<RankKey> = cursor::decode(raw)?;
    match after {
        Some((order, ..)) if order != asked => Err(InvalidCursor.into()),
        after => Ok(after),
    }
}
