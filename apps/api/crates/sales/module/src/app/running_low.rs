//! What is running low: units sold lately against units left, per variant
//! and store. Sales counts what was sold, by the day of the sale: inventory
//! only knows when a sale was typed in. Inventory counts what is left,
//! through its lib.rs in the same transaction.

use kernel::DatePeriod;
use platform::cursor;
use sales_domain::{RESTOCK_WINDOW_DAYS, RestockNeed};
use uuid::Uuid;

use super::error::Sales;
use super::report_views::{RunningLow, RunningLowItem};
use super::variants::Variants;
use super::{PAGE_SIZE, ReportProof, SalesDeps, begin_report};
use crate::infra::report_reads;
use inventory::ShelfStock;

/// Most urgent first, then by the variant's name; ids make it unique.
type UrgencyKey = (RestockNeed, String, Uuid, Uuid);

pub(crate) async fn running_low(
    deps: &SalesDeps,
    proof: &ReportProof,
    store: Option<Uuid>,
    raw_cursor: Option<&str>,
) -> Sales<RunningLow> {
    let after: Option<UrgencyKey> = cursor::decode(raw_cursor)?;
    let (mut tx, today) = begin_report(deps, proof, store).await?;
    let window = DatePeriod::ending_on(today, RESTOCK_WINDOW_DAYS);
    let sold = report_reads::sold_by_store(tx.conn(), window, store).await?;
    let wanted: Vec<(Uuid, Uuid)> = sold.iter().map(|(place, _)| *place).collect();
    let left = inventory::shelf_stock(&mut tx, &wanted, today).await?;
    let ids: Vec<Uuid> = wanted.iter().map(|(variant, _)| *variant).collect();
    let variants = Variants::load(&mut tx, &ids).await?;
    tx.commit().await?;
    let keyed = sold
        .iter()
        // An archived store has no shelf to restock: inventory leaves it out.
        .filter_map(|(place, units)| Some((*units, left.get(place)?)))
        .filter(|(units, shelf)| need(*units, shelf).is_low())
        .map(|(units, shelf)| keyed_item(units, shelf, &variants))
        .collect::<Sales<Vec<_>>>()?;
    let (items, next_cursor) = cursor::page_sorted(keyed, after.as_ref(), PAGE_SIZE);
    Ok(RunningLow {
        period: window.into(),
        items,
        next_cursor,
    })
}

fn need(sold: i64, shelf: &ShelfStock) -> RestockNeed {
    RestockNeed {
        sold,
        left: shelf.available + shelf.incoming,
    }
}

fn keyed_item(
    sold: i64,
    shelf: &ShelfStock,
    variants: &Variants,
) -> Sales<(UrgencyKey, RunningLowItem)> {
    let facts = variants.facts(shelf.variant_id)?;
    let key = (
        need(sold, shelf),
        facts.sort_key.clone(),
        shelf.variant_id,
        shelf.store.id,
    );
    let item = RunningLowItem {
        variant: facts.reference.clone(),
        store: shelf.store.clone(),
        sold_units: sold,
        available_units: shelf.available,
        incoming_units: shelf.incoming,
    };
    Ok((key, item))
}
