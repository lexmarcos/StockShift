//! An entry's request, and whether a repeated idempotency key is that
//! request again. The key alone never answers: a key used for other items is
//! a 409 naming the entry it made (`KeyMade`), or the person would be told
//! that what they are holding was recorded when it wasn't.
//!
//! The comparison reads what the first request wrote and nothing changes
//! later (the header, the lines and their lots; what became of the units
//! doesn't matter), so entries from before this rule are judged too. A new
//! field of the request is compared or it doesn't compile (every struct is
//! taken apart without `..`), and `bin/server/tests/stock_replays.rs` walks
//! the contract's properties.

use catalog_domain::FreeText;
use inventory_domain::{EntryItem, EntryKind, parse_entry_items, parse_note};
use platform::auth::cost::CostCents;
use platform::db::TenantTx;
use uuid::Uuid;

use super::entries::{NewEntry, Outcome, entry_rows, view_of};
use super::error::{Inventory, InventoryError};
use super::views::Entry;
use crate::infra::entries::{HeaderRow, LineRow};

/// `NewEntry` once its text parsed.
pub(super) struct AskedEntry {
    pub store: Uuid,
    pub key: Uuid,
    pub kind: EntryKind,
    pub note: Option<FreeText>,
    pub items: Vec<EntryItem>,
}

impl AskedEntry {
    pub fn parse(input: NewEntry<'_>) -> Inventory<Self> {
        let NewEntry {
            store_id,
            idempotency_key,
            kind,
            note,
            items,
        } = input;
        Ok(Self {
            store: store_id,
            key: idempotency_key,
            items: parse_entry_items(&items)?,
            kind: kind.map_or(Ok(EntryKind::Purchase), EntryKind::parse)?,
            note: parse_note(note)?,
        })
    }

    /// Whether this request made the entry stored as `header` and `lines`.
    /// The lines' order counts: it is the order of the labels.
    fn made(&self, header: &HeaderRow, lines: &[LineRow]) -> bool {
        let Self {
            store,
            key: _,
            kind,
            note,
            items,
        } = self;
        header.store_id == *store
            && header.kind == kind.as_str()
            && header.note.as_deref() == note.as_ref().map(FreeText::as_str)
            && items.len() == lines.len()
            && items
                .iter()
                .zip(lines)
                .all(|(item, line)| wrote(item, line))
    }
}

/// Whether `item` is what `line` recorded.
fn wrote(item: &EntryItem, line: &LineRow) -> bool {
    let EntryItem {
        variant_id,
        lot_code,
        expires_on,
        quantity,
        unit_cost_cents,
    } = item;
    line.variant_id == *variant_id
        && line.lot_code.as_deref() == lot_code.as_ref().map(FreeText::as_str)
        && line.expires_on == *expires_on
        && line.quantity == i32::from(*quantity)
        && line.unit_cost_cents == CostCents::from_cents(*unit_cost_cents)
}

/// The key's entry `id`, if `asked` is the request that made it. The key was
/// found under RLS: one taken in a store the caller can't access never gets
/// here (`KeyReused`).
pub(super) async fn replay(
    mut tx: TenantTx,
    id: Uuid,
    asked: &AskedEntry,
) -> Inventory<Outcome<Entry>> {
    let (header, lines) = entry_rows(&mut tx, id).await?;
    if !asked.made(&header, &lines) {
        return Err(InventoryError::KeyMade {
            key: asked.key,
            made: "entry",
            id,
        });
    }
    let entry = view_of(&mut tx, (header, lines)).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(entry))
}
