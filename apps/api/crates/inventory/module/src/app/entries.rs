//! Stock entries (receiving an order): one unit per item received, each
//! with a fresh code. Idempotent by key: the same key again returns the
//! entry it created, never a second one (unique index, 0014).

use catalog::UserRef;
use inventory_domain::{EntryItem, EntryKind, RawEntryItem, parse_entry_items, parse_note};
use platform::auth::AuthContext;
use platform::auth::cost::CostSight;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::StockManage;
use platform::db::TenantTx;
use uuid::Uuid;

use super::cursor::{self, PAGE_SIZE};
use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::stores::require_store;
use super::units::corrupt;
use super::views::{Entry, EntryItemView, EntryPage, EntrySummary, Lot, StoreRef};
use super::{InventoryDeps, begin};
use crate::infra::entries::{self, EntryHeader, HeaderRow, ItemRow};

pub(crate) type StockProof = Authorized<StockManage>;

/// Rounds of fresh codes for one item before giving up. A collision needs
/// two of ~887 million codes to meet; 8 rounds in a row is a broken RNG.
const MAX_CODE_ROUNDS: usize = 8;

/// A write that may have been done before under the same idempotency key.
#[derive(Debug)]
pub(crate) enum Outcome<T> {
    Created(T),
    /// The key was used already: this is what that request created.
    Replayed(T),
}

pub(crate) struct NewEntry<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    /// Absent = a purchase.
    pub kind: Option<&'a str>,
    pub note: Option<&'a str>,
    pub items: Vec<RawEntryItem<'a>>,
}

pub(crate) async fn create_entry(
    deps: &InventoryDeps,
    proof: &StockProof,
    input: NewEntry<'_>,
) -> Inventory<Outcome<Entry>> {
    let items = parse_entry_items(&input.items)?;
    let kind = input
        .kind
        .map_or(Ok(EntryKind::Purchase), EntryKind::parse)?;
    let note = parse_note(input.note)?;
    let mut tx = begin(deps, proof.context()).await?;
    require_store(tx.conn(), input.store_id).await?;
    let variant_ids: Vec<Uuid> = items.iter().map(|item| item.variant_id).collect();
    Variants::load_all(&mut tx, &variant_ids).await?;
    let id = Uuid::now_v7();
    let header = EntryHeader {
        id,
        store: input.store_id,
        key: input.idempotency_key,
        kind,
        note: note.as_ref().map(|n| n.as_str()),
    };
    if !entries::insert(tx.conn(), proof.context().tenant_id(), &header).await? {
        return replay(tx, input.idempotency_key).await;
    }
    for (position, item) in (0i16..).zip(&items) {
        receive_item(deps, &mut tx, (id, input.store_id, position), item).await?;
    }
    let entry = entry_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(entry))
}

/// The key is taken: answer with its entry. Invisible to the caller (it is
/// in a store they can't access) → 409, never someone else's entry.
async fn replay(mut tx: TenantTx, key: Uuid) -> Inventory<Outcome<Entry>> {
    let existing = entries::by_key(tx.conn(), key)
        .await?
        .ok_or(InventoryError::KeyReused(key))?;
    let entry = entry_view(&mut tx, existing).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(entry))
}

async fn receive_item(
    deps: &InventoryDeps,
    tx: &mut TenantTx,
    (entry, store, position): (Uuid, Uuid, i16),
    item: &EntryItem,
) -> Inventory<()> {
    let lot_code = item.lot_code.as_ref().map(|code| code.as_str());
    let lot = entries::lot(tx.conn(), item.variant_id, lot_code, item.expires_on).await?;
    let row = ItemRow {
        entry,
        store,
        position,
        lot,
        variant: item.variant_id,
        quantity: i32::from(item.quantity),
        unit_cost_cents: item.unit_cost_cents,
    };
    entries::insert_item(tx.conn(), &row).await?;
    insert_units_with_fresh_codes(deps, tx, &row, usize::from(item.quantity)).await
}

/// Codes come from the injected source; a code the company already uses is
/// skipped by the database and retried with a new one.
async fn insert_units_with_fresh_codes(
    deps: &InventoryDeps,
    tx: &mut TenantTx,
    row: &ItemRow,
    count: usize,
) -> Inventory<()> {
    let mut missing = count;
    for _ in 0..MAX_CODE_ROUNDS {
        let codes = fresh_codes(deps, missing)?;
        let inserted = entries::insert_units(tx.conn(), row, &codes).await?;
        missing = missing.saturating_sub(inserted.len());
        if missing == 0 {
            return Ok(());
        }
    }
    Err(InventoryError::Internal(format!(
        "no free unit code after {MAX_CODE_ROUNDS} rounds"
    )))
}

/// `count` distinct codes.
fn fresh_codes(deps: &InventoryDeps, count: usize) -> Inventory<Vec<String>> {
    let mut codes: Vec<String> = Vec::with_capacity(count);
    while codes.len() < count {
        let code = deps
            .codes
            .next_code()
            .map_err(|error| InventoryError::Internal(error.to_string()))?;
        if !codes.iter().any(|c| c == code.as_str()) {
            codes.push(code.as_str().to_owned());
        }
    }
    Ok(codes)
}

pub(crate) async fn show_entry(
    deps: &InventoryDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Inventory<Entry> {
    let mut tx = begin(deps, auth).await?;
    let entry = entry_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(entry)
}

async fn entry_view(tx: &mut TenantTx, id: Uuid) -> Inventory<Entry> {
    let sight = CostSight::of(tx.auth());
    let header = entries::header(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("entry", id))?;
    let lines = entries::lines(tx.conn(), id).await?;
    let ids: Vec<Uuid> = lines.iter().map(|line| line.variant_id).collect();
    let variants = Variants::load(tx, &ids).await?;
    let items = lines
        .into_iter()
        .map(|line| {
            Ok(EntryItemView {
                variant: variants.reference(line.variant_id)?,
                lot: Lot {
                    id: line.lot_id,
                    code: line.lot_code,
                    expires_on: line.expires_on,
                },
                quantity: line.quantity,
                unit_cost_cents: sight.show(line.unit_cost_cents),
                unit_codes: line.unit_codes,
            })
        })
        .collect::<Inventory<_>>()?;
    let summary = summary_from_row(header)?;
    Ok(Entry {
        id: summary.id,
        kind: summary.kind,
        store: summary.store,
        created_at: summary.created_at,
        created_by: summary.created_by,
        note: summary.note,
        items,
    })
}

/// One page of entries, newest first; `store` must be visible when given.
pub(crate) async fn list_entries(
    deps: &InventoryDeps,
    auth: &AuthContext,
    store: Option<Uuid>,
    raw_cursor: Option<&str>,
) -> Inventory<EntryPage> {
    let after: Option<(i64, Uuid)> = cursor::decode(raw_cursor)?;
    let mut tx = begin(deps, auth).await?;
    if let Some(store) = store {
        require_store(tx.conn(), store).await?;
    }
    let limit = i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX);
    let rows = entries::headers(tx.conn(), store, after, limit).await?;
    tx.commit().await?;
    let summaries = rows
        .into_iter()
        .map(summary_from_row)
        .collect::<Inventory<_>>()?;
    let (items, next_cursor) =
        cursor::page(summaries, |s: &EntrySummary| (micros(s.created_at), s.id));
    Ok(EntryPage { items, next_cursor })
}

fn micros(at: time::OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000).unwrap_or(i64::MAX)
}

fn summary_from_row(row: HeaderRow) -> Inventory<EntrySummary> {
    let kind = EntryKind::parse(&row.kind).map_err(|_| corrupt("entry kind", &row.kind))?;
    Ok(EntrySummary {
        id: row.id,
        kind: kind.into(),
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        created_at: row.created_at,
        created_by: UserRef {
            id: row.created_by,
            display_name: row.author_name,
        },
        note: row.note,
        item_count: row.item_count,
        unit_count: row.unit_count,
    })
}
