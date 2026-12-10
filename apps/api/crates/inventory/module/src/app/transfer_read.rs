//! Reading transfers: one with its units, or a page of summaries.

use catalog::UserRef;
use platform::db::TenantTx;
use uuid::Uuid;

use super::cursor;
use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::transfer_views::{
    Transfer, TransferMissingView, TransferPage, TransferStatus, TransferSummary, TransferUnit,
    TransferUnitCounts, TransferUnitState,
};
use super::units::corrupt;
use super::views::{Lot, StoreRef};
use crate::infra::transfers::{self, LineRow, TransferFilter, TransferRow};

pub(crate) struct TransferListQuery<'a> {
    /// From or to this store (which the caller must access).
    pub store_id: Option<Uuid>,
    pub status: Option<TransferStatus>,
    pub cursor: Option<&'a str>,
}

/// The visible transfer `id`, with its units by code.
pub(crate) async fn transfer_view(tx: &mut TenantTx, id: Uuid) -> Inventory<Transfer> {
    let row = transfers::header(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("transfer", id))?;
    let lines = transfers::lines(tx.conn(), id, None).await?;
    let ids: Vec<Uuid> = lines.iter().map(|line| line.variant_id).collect();
    let variants = Variants::load(tx, &ids).await?;
    let units = lines
        .into_iter()
        .map(|line| unit(line, &variants))
        .collect::<Inventory<_>>()?;
    let summary = summary(row)?;
    Ok(Transfer {
        id: summary.id,
        status: summary.status,
        from_store: summary.from_store,
        to_store: summary.to_store,
        created_at: summary.created_at,
        created_by: summary.created_by,
        note: summary.note,
        units,
        completed_at: summary.completed_at,
        completed_by: summary.completed_by,
        missing: summary.missing,
    })
}

pub(crate) async fn transfer_page(
    tx: &mut TenantTx,
    query: &TransferListQuery<'_>,
    after: Option<(i64, Uuid)>,
    limit: i64,
) -> Inventory<TransferPage> {
    let filter = TransferFilter {
        store: query.store_id,
        status: query.status.map(status_str),
        after,
        limit,
    };
    let rows = transfers::headers(tx.conn(), &filter).await?;
    let summaries = rows.into_iter().map(summary).collect::<Inventory<_>>()?;
    let (items, next_cursor) = cursor::page(summaries, |s: &TransferSummary| {
        (micros(s.created_at), s.id)
    });
    Ok(TransferPage { items, next_cursor })
}

fn micros(at: time::OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000).unwrap_or(i64::MAX)
}

const fn status_str(status: TransferStatus) -> &'static str {
    match status {
        TransferStatus::InTransit => "in_transit",
        TransferStatus::Completed => "completed",
    }
}

fn unit(line: LineRow, variants: &Variants) -> Inventory<TransferUnit> {
    Ok(TransferUnit {
        variant: variants.reference(line.variant_id)?,
        lot: Lot {
            id: line.lot_id,
            code: line.lot_code,
            expires_on: line.expires_on,
        },
        state: unit_state(&line.state)?,
        code: line.code,
    })
}

fn summary(row: TransferRow) -> Inventory<TransferSummary> {
    let completed_by = match (row.completed_by, row.completer_name) {
        (Some(id), Some(display_name)) => Some(UserRef { id, display_name }),
        _ => None,
    };
    Ok(TransferSummary {
        id: row.id,
        status: transfer_status(&row.status)?,
        from_store: StoreRef {
            id: row.from_store_id,
            name: row.from_name,
        },
        to_store: StoreRef {
            id: row.to_store_id,
            name: row.to_name,
        },
        created_at: row.created_at,
        created_by: UserRef {
            id: row.created_by,
            display_name: row.author_name,
        },
        note: row.note,
        units: TransferUnitCounts {
            in_transit: row.in_transit,
            received: row.received,
            returned: row.returned,
            lost: row.lost,
        },
        completed_at: row.completed_at,
        completed_by,
        missing: row.missing_resolution.as_deref().map(missing).transpose()?,
    })
}

fn transfer_status(raw: &str) -> Inventory<TransferStatus> {
    match raw {
        "in_transit" => Ok(TransferStatus::InTransit),
        "completed" => Ok(TransferStatus::Completed),
        other => Err(corrupt("transfer status", other)),
    }
}

fn unit_state(raw: &str) -> Inventory<TransferUnitState> {
    match raw {
        "in_transit" => Ok(TransferUnitState::InTransit),
        "received" => Ok(TransferUnitState::Received),
        "returned" => Ok(TransferUnitState::Returned),
        "lost" => Ok(TransferUnitState::Lost),
        other => Err(corrupt("transfer unit state", other)),
    }
}

fn missing(raw: &str) -> Inventory<TransferMissingView> {
    match raw {
        "return" => Ok(TransferMissingView::Return),
        "lost" => Ok(TransferMissingView::Lost),
        other => Err(corrupt("transfer resolution", other)),
    }
}
