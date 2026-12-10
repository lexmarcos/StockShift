//! Reading counts: one with its outcome, the progress of a scan, or a page.

use catalog::UserRef;
use inventory_domain::UnitCode;
use platform::db::TenantTx;
use uuid::Uuid;

use super::count_views::{
    Count, CountClosingView, CountMissingView, CountPage, CountProgress, CountStatus, CountSummary,
    ScannedUnit, UnexpectedUnit, UnexpectedWhy,
};
use super::cursor;
use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::transfer_views::UnitLine;
use super::units::corrupt;
use super::views::{Lot, StoreRef};
use crate::infra::counts::{self, CountFilter, CountLineRow, CountRow};

pub(crate) struct CountListQuery<'a> {
    pub store_id: Option<Uuid>,
    pub status: Option<CountStatus>,
    pub cursor: Option<&'a str>,
}

/// A line as the API shows it: expected (found or missing) or why not.
struct Line {
    unit: UnitLine,
    expected: bool,
    scanned: bool,
    why: Option<UnexpectedWhy>,
}

/// The visible count `id` with its missing and unexpected units.
pub(crate) async fn count_view(tx: &mut TenantTx, id: Uuid) -> Inventory<Count> {
    let row = counts::header(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("count", id))?;
    let lines = load_lines(tx, id).await?;
    let tally = Tally::of(&lines);
    let closing = closing(&row)?;
    let summary = summary(row)?;
    let (missing, unexpected) = split(lines);
    Ok(Count {
        id: summary.id,
        store: summary.store,
        status: summary.status,
        created_at: summary.created_at,
        created_by: summary.created_by,
        closed_at: summary.closed_at,
        closed_by: summary.closed_by,
        note: summary.note,
        scanned_count: tally.scanned,
        expected_count: tally.expected,
        missing,
        unexpected,
        closing,
    })
}

fn split(lines: Vec<Line>) -> (Vec<UnitLine>, Vec<UnexpectedUnit>) {
    let mut missing = Vec::new();
    let mut unexpected = Vec::new();
    for line in lines {
        match (line.expected, line.scanned, line.why) {
            (true, false, _) => missing.push(line.unit),
            (false, _, Some(why)) => unexpected.push(UnexpectedUnit {
                unit: line.unit,
                why,
            }),
            _ => {}
        }
    }
    (missing, unexpected)
}

#[derive(Default)]
struct Tally {
    scanned: i64,
    expected: i64,
    missing: i64,
    unexpected: i64,
}

impl Tally {
    fn of(lines: &[Line]) -> Self {
        let mut tally = Self::default();
        for line in lines {
            tally.scanned += i64::from(line.scanned);
            tally.expected += i64::from(line.expected);
            tally.missing += i64::from(line.expected && !line.scanned);
            tally.unexpected += i64::from(!line.expected);
        }
        tally
    }
}

/// The count's totals and how it sees the units of this request.
pub(crate) async fn progress(
    tx: &mut TenantTx,
    id: Uuid,
    codes: &[UnitCode],
) -> Inventory<CountProgress> {
    let lines = load_lines(tx, id).await?;
    let tally = Tally::of(&lines);
    let scanned = codes
        .iter()
        .filter_map(|code| lines.iter().find(|l| l.unit.code == code.as_str()))
        .map(|line| ScannedUnit {
            unit: line.unit.clone(),
            expected: line.expected,
            why: line.why,
        })
        .collect();
    Ok(CountProgress {
        scanned_count: tally.scanned,
        expected_count: tally.expected,
        missing_count: tally.missing,
        unexpected_count: tally.unexpected,
        scanned,
    })
}

async fn load_lines(tx: &mut TenantTx, id: Uuid) -> Inventory<Vec<Line>> {
    let rows = counts::lines(tx.conn(), id).await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.variant_id).collect();
    let variants = Variants::load(tx, &ids).await?;
    rows.into_iter().map(|row| line(row, &variants)).collect()
}

fn line(row: CountLineRow, variants: &Variants) -> Inventory<Line> {
    let (expected, scanned, why) = match row.place.as_str() {
        "found" => (true, true, None),
        "missing" => (true, false, None),
        "other_store" => (false, true, Some(UnexpectedWhy::OtherStore)),
        "in_transit" => (false, true, Some(UnexpectedWhy::InTransit)),
        "sold" => (false, true, Some(UnexpectedWhy::Sold)),
        "written_off" => (false, true, Some(UnexpectedWhy::WrittenOff)),
        other => return Err(corrupt("count line place", other)),
    };
    let unit = UnitLine {
        variant: variants.reference(row.variant_id)?,
        lot: Lot {
            id: row.lot_id,
            code: row.lot_code,
            expires_on: row.expires_on,
        },
        code: row.code,
    };
    Ok(Line {
        unit,
        expected,
        scanned,
        why,
    })
}

pub(crate) async fn count_page(
    tx: &mut TenantTx,
    query: &CountListQuery<'_>,
    after: Option<(i64, Uuid)>,
    limit: i64,
) -> Inventory<CountPage> {
    let filter = CountFilter {
        store: query.store_id,
        status: query.status.map(|status| match status {
            CountStatus::Open => "open",
            CountStatus::Closed => "closed",
        }),
        after,
        limit,
    };
    let rows = counts::headers(tx.conn(), &filter).await?;
    let summaries = rows.into_iter().map(summary).collect::<Inventory<_>>()?;
    let (items, next_cursor) = cursor::page(summaries, |s: &CountSummary| {
        let micros = s.created_at.unix_timestamp_nanos() / 1_000;
        (i64::try_from(micros).unwrap_or(i64::MAX), s.id)
    });
    Ok(CountPage { items, next_cursor })
}

fn closing(row: &CountRow) -> Inventory<Option<CountClosingView>> {
    let (Some(missing), Some(bring_here)) = (row.missing_resolution.as_deref(), row.bring_here)
    else {
        return Ok(None);
    };
    let missing = match missing {
        "write_off" => CountMissingView::WriteOff,
        "keep" => CountMissingView::Keep,
        other => return Err(corrupt("count resolution", other)),
    };
    Ok(Some(CountClosingView {
        missing,
        bring_here,
    }))
}

fn summary(row: CountRow) -> Inventory<CountSummary> {
    let status = match row.status.as_str() {
        "open" => CountStatus::Open,
        "closed" => CountStatus::Closed,
        other => return Err(corrupt("count status", other)),
    };
    let closed_by = match (row.closed_by, row.closer_name) {
        (Some(id), Some(display_name)) => Some(UserRef { id, display_name }),
        _ => None,
    };
    Ok(CountSummary {
        id: row.id,
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        status,
        created_at: row.created_at,
        created_by: UserRef {
            id: row.created_by,
            display_name: row.author_name,
        },
        closed_at: row.closed_at,
        closed_by,
        note: row.note,
        scanned_count: row.scanned_count,
    })
}
