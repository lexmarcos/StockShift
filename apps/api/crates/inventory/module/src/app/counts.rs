//! Stock counts (migration 0017): open one per store, scan what is there,
//! close with a decision. The database records the outcome and applies the
//! decision when the count closes; Rust maps its refusals.

use inventory_domain::{UnitCode, parse_count_closing, parse_note, parse_unit_codes};
use platform::auth::AuthContext;
use platform::db::TenantTx;
use uuid::Uuid;

use super::count_read::{CountListQuery, count_page, count_view, progress};
use super::count_views::{Count, CountPage, CountProgress};
use super::cursor::{self, PAGE_SIZE};
use super::entries::{Outcome, StockProof};
use super::error::{Inventory, InventoryError};
use super::stores::require_store;
use super::{InventoryDeps, begin};
use crate::infra::counts;

const SCAN_UNIT_FKEY: &str = "stock_count_scans_unit_fkey";

pub(crate) struct NewCount<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub note: Option<&'a str>,
}

/// Opens a count in a store the caller can access; 409 naming the count
/// already open there. Idempotent by key and content, like entries.
pub(crate) async fn create_count(
    deps: &InventoryDeps,
    proof: &StockProof,
    input: NewCount<'_>,
) -> Inventory<Outcome<Count>> {
    let NewCount {
        store_id,
        idempotency_key: key,
        note,
    } = input;
    let note = parse_note(note)?;
    let note = note.as_ref().map(|n| n.as_str());
    let mut tx = begin(deps, proof.context()).await?;
    // Before every other check: a repeat is answered even if the store was
    // archived since.
    if let Some(existing) = counts::by_key(tx.conn(), key).await? {
        return replay(tx, existing, (key, store_id, note)).await;
    }
    let store = require_store(tx.conn(), store_id).await?;
    let id = Uuid::now_v7();
    let header = (id, store_id, key);
    if counts::insert(tx.conn(), proof.context().tenant_id(), header, note).await? {
        let view = count_view(&mut tx, id).await?;
        tx.commit().await?;
        return Ok(Outcome::Created(view));
    }
    if let Some(existing) = counts::by_key(tx.conn(), key).await? {
        return replay(tx, existing, (key, store_id, note)).await;
    }
    match counts::open_in(tx.conn(), store_id).await? {
        Some(count) => Err(InventoryError::CountOpen {
            store: store.name,
            count,
        }),
        None => Err(InventoryError::KeyReused(key)),
    }
}

/// The key's count `id` as it is now, if this request (`store`, `note`)
/// opened it; otherwise a 409 naming it.
async fn replay(
    mut tx: TenantTx,
    id: Uuid,
    (key, store, note): (Uuid, Uuid, Option<&str>),
) -> Inventory<Outcome<Count>> {
    let row = counts::header(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("count", id))?;
    if row.store_id != store || row.note.as_deref() != note {
        return Err(InventoryError::KeyMade {
            key,
            made: "count",
            id,
        });
    }
    let view = count_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(view))
}

/// Records scans (a code scanned before is a no-op) and returns the
/// progress. Malformed codes → 422; a code the company doesn't have → 404.
pub(crate) async fn scan_units(
    deps: &InventoryDeps,
    proof: &StockProof,
    id: Uuid,
    unit_codes: &[&str],
) -> Inventory<CountProgress> {
    let codes = parse_unit_codes(unit_codes)?;
    let mut tx = begin(deps, proof.context()).await?;
    let store = counts::header(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("count", id))?
        .store_id;
    for code in &codes {
        record_scan(&mut tx, (id, store), code).await?;
    }
    let progress = progress(&mut tx, id, &codes).await?;
    tx.commit().await?;
    Ok(progress)
}

async fn record_scan(tx: &mut TenantTx, count: (Uuid, Uuid), code: &UnitCode) -> Inventory<()> {
    counts::scan(tx.conn(), count, code.as_str())
        .await
        .map_err(|error| {
            let unknown = error
                .as_database_error()
                .is_some_and(|db| db.constraint() == Some(SCAN_UNIT_FKEY));
            match unknown {
                true => InventoryError::not_found("unit", code),
                false => error.into(),
            }
        })
}

/// Closes the count: missing units written off or kept, scanned units of
/// other (accessible) stores brought here when asked; units a payment link
/// reserves stay as they are. Closing twice: the database's SSCNT (409).
pub(crate) async fn close_count(
    deps: &InventoryDeps,
    proof: &StockProof,
    id: Uuid,
    (missing, bring_here): (&str, bool),
) -> Inventory<Count> {
    let closing = parse_count_closing(missing, bring_here)?;
    let mut tx = begin(deps, proof.context()).await?;
    let decision = (closing.missing.as_str(), closing.bring_here);
    if !counts::close(tx.conn(), id, decision, deps.clock.now()).await? {
        return Err(InventoryError::not_found("count", id));
    }
    let view = count_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

pub(crate) async fn show_count(
    deps: &InventoryDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Inventory<Count> {
    let mut tx = begin(deps, auth).await?;
    let view = count_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

/// One page of the caller's stores' counts, newest first.
pub(crate) async fn list_counts(
    deps: &InventoryDeps,
    auth: &AuthContext,
    query: CountListQuery<'_>,
) -> Inventory<CountPage> {
    let after: Option<(i64, Uuid)> = cursor::decode(query.cursor)?;
    let mut tx = begin(deps, auth).await?;
    if let Some(store) = query.store_id {
        require_store(tx.conn(), store).await?;
    }
    let limit = i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX);
    let page = count_page(&mut tx, &query, after, limit).await?;
    tx.commit().await?;
    Ok(page)
}
