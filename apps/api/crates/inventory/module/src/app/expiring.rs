//! Units in stock that expired or will soon, per lot and store. Units a
//! payment link reserves are on the shelf: they count, and are counted
//! apart too.

use inventory_domain::{EXPIRY_HORIZON_DAYS, ExpiryGroup};
use platform::auth::cost::{CostCents, CostSight};
use time::{Date, Duration};
use uuid::Uuid;

use super::cursor;
use super::error::Inventory;
use super::refs::Variants;
use super::report_views::{ExpiringLot, ExpiringReport, ExpiringUnits, ExpiryGroupTotal};
use super::views::{Lot, StoreRef};
use super::{InventoryDeps, ReportProof, begin_report};
use crate::infra::report_reads::{self as reads, ExpiringRow};

/// The soonest first, then the variant's name; ids make it unique.
type ExpiryKey = (Date, String, Uuid, Uuid);

pub(crate) async fn expiring(
    deps: &InventoryDeps,
    proof: &ReportProof,
    store: Option<Uuid>,
    raw_cursor: Option<&str>,
) -> Inventory<ExpiringReport> {
    let after: Option<ExpiryKey> = cursor::decode(raw_cursor)?;
    let sight = CostSight::of(proof.context());
    let (mut tx, today) = begin_report(deps, proof, store).await?;
    let horizon = today.saturating_add(Duration::days(i64::from(EXPIRY_HORIZON_DAYS)));
    let rows = reads::expiring(tx.conn(), horizon, deps.clock.now(), store).await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.variant_id).collect();
    let variants = Variants::load(&mut tx, &ids).await?;
    tx.commit().await?;
    let groups = ExpiryGroup::ALL
        .into_iter()
        .map(|group| group_total(group, &rows, today, sight))
        .collect();
    let keyed = rows
        .into_iter()
        .filter_map(|row| Some((group_of(&row, today)?, row)))
        .map(|(group, row)| keyed_lot(group, row, today, (&variants, sight)))
        .collect::<Inventory<Vec<_>>>()?;
    let (items, next_cursor) = cursor::page_sorted(keyed, after.as_ref());
    Ok(ExpiringReport {
        today,
        groups,
        items,
        next_cursor,
    })
}

fn days_left(row: &ExpiringRow, today: Date) -> i32 {
    row.expires_on.to_julian_day() - today.to_julian_day()
}

fn group_of(row: &ExpiringRow, today: Date) -> Option<ExpiryGroup> {
    ExpiryGroup::of(days_left(row, today))
}

fn keyed_lot(
    group: ExpiryGroup,
    row: ExpiringRow,
    today: Date,
    (variants, sight): (&Variants, CostSight),
) -> Inventory<(ExpiryKey, ExpiringLot)> {
    let facts = variants.facts(row.variant_id)?;
    let key = (
        row.expires_on,
        facts.sort_key.clone(),
        row.lot_id,
        row.store_id,
    );
    let item = ExpiringLot {
        group: group.into(),
        days_left: i64::from(days_left(&row, today)),
        variant: facts.reference.clone(),
        stock: units_of(std::iter::once(&row), sight),
        lot: Lot {
            id: row.lot_id,
            code: row.lot_code,
            expires_on: Some(row.expires_on),
        },
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
    };
    Ok((key, item))
}

fn group_total(
    group: ExpiryGroup,
    rows: &[ExpiringRow],
    today: Date,
    sight: CostSight,
) -> ExpiryGroupTotal {
    let inside = rows
        .iter()
        .filter(|row| group_of(row, today) == Some(group));
    ExpiryGroupTotal {
        group: group.into(),
        total: units_of(inside, sight),
    }
}

fn units_of<'a>(
    rows: impl Iterator<Item = &'a ExpiringRow> + Clone,
    sight: CostSight,
) -> ExpiringUnits {
    let cost: CostCents = rows.clone().map(|row| row.cost_cents).sum();
    ExpiringUnits {
        units: rows.clone().map(|row| row.units).sum(),
        reserved_units: rows.map(|row| row.reserved_units).sum(),
        cost_cents: sight.show(cost),
    }
}
