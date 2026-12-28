//! Transfers between stores (migration 0015): the origin's people send
//! units, the destination's people receive them and complete the transfer,
//! which settles what never arrived. Idempotent by key and content, like
//! entries (`bin/server/tests/stock_replays.rs`). The
//! database is the guard (store policies, unit guard, completion trigger);
//! Rust names the unit and the reason.

use inventory_domain::{
    NewTransfer, TransferMissing, UnitChange, UnitCode, parse_transfer, parse_unit_codes,
};
use platform::auth::AuthContext;
use platform::db::TenantTx;
use uuid::Uuid;

use super::cursor::{self, PAGE_SIZE};
use super::entries::{Outcome, StockProof};
use super::error::{Inventory, InventoryError};
use super::stores::require_store;
use super::transfer_read::{TransferListQuery, transfer_page, transfer_view};
use super::transfer_views::{Transfer, TransferPage};
use super::unit_locks::{Taking, explain, lock_units, same_codes};
use super::views::StoreRef;
use super::{InventoryDeps, begin};
use crate::infra::{directory, transfers};

pub(crate) struct NewTransferInput<'a> {
    pub idempotency_key: Uuid,
    pub from_store_id: Uuid,
    pub to_store_id: Uuid,
    pub unit_codes: Vec<&'a str>,
    pub note: Option<&'a str>,
}

/// Sends the units: each must be in stock at the origin (which the caller
/// must access); the destination may be any store of the company.
pub(crate) async fn create_transfer(
    deps: &InventoryDeps,
    proof: &StockProof,
    input: NewTransferInput<'_>,
) -> Inventory<Outcome<Transfer>> {
    let (key, request) = parse_request(input)?;
    let mut tx = begin(deps, proof.context()).await?;
    // Before every other check: a repeat is answered even if a store was
    // archived since.
    if let Some(existing) = transfers::by_key(tx.conn(), key).await? {
        return replay(tx, existing, (key, &request)).await;
    }
    require_store(tx.conn(), request.from_store).await?;
    require_any_store(tx.conn(), request.to_store).await?;
    let id = Uuid::now_v7();
    let header = (id, request.from_store, request.to_store, key);
    let note = request.note.as_ref().map(|n| n.as_str());
    let tenant = proof.context().tenant_id();
    let at = deps.clock.now();
    if !transfers::insert(tx.conn(), tenant, header, note, at).await? {
        // Taken while this one waited, or by a transfer the caller can't see.
        let existing = transfers::by_key(tx.conn(), key).await?;
        let existing = existing.ok_or(InventoryError::KeyReused(key))?;
        return replay(tx, existing, (key, &request)).await;
    }
    let taking = Taking {
        change: UnitChange::Send,
        action: "transferred",
        store: request.from_store,
        at,
    };
    send(&mut tx, id, &request.codes, taking).await?;
    let view = transfer_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(view))
}

async fn send(tx: &mut TenantTx, id: Uuid, codes: &[UnitCode], taking: Taking) -> Inventory<()> {
    let locked = lock_units(tx, codes, taking).await?;
    let ids: Vec<Uuid> = locked.iter().map(|unit| unit.id).collect();
    transfers::send_units(tx.conn(), id, &ids)
        .await
        .map_err(|error| explain(error, &locked, taking))
}

/// The request's key and content. Taken apart without `..`, as in `made`: a
/// new field is compared or it doesn't compile.
fn parse_request(input: NewTransferInput<'_>) -> Inventory<(Uuid, NewTransfer)> {
    let NewTransferInput {
        idempotency_key,
        from_store_id,
        to_store_id,
        unit_codes,
        note,
    } = input;
    let request = parse_transfer(from_store_id, to_store_id, &unit_codes, note)?;
    Ok((idempotency_key, request))
}

/// The key's transfer `id` as it is now, if `asked` is the request that made
/// it; otherwise a 409 naming it.
async fn replay(
    mut tx: TenantTx,
    id: Uuid,
    (key, asked): (Uuid, &NewTransfer),
) -> Inventory<Outcome<Transfer>> {
    if !made(&mut tx, id, asked).await? {
        return Err(InventoryError::KeyMade {
            key,
            made: "transfer",
            id,
        });
    }
    let view = transfer_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(view))
}

/// Whether `asked` made transfer `id`: its stores, note and lines, which
/// keep every unit sent whatever became of it.
async fn made(tx: &mut TenantTx, id: Uuid, asked: &NewTransfer) -> Inventory<bool> {
    let NewTransfer {
        from_store,
        to_store,
        codes,
        note,
    } = asked;
    let row = transfers::header(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("transfer", id))?;
    let sent = transfers::lines(tx.conn(), id, None).await?;
    Ok(row.from_store_id == *from_store
        && row.to_store_id == *to_store
        && row.note.as_deref() == note.as_ref().map(|n| n.as_str())
        && same_codes(codes, sent.into_iter().map(|line| line.code)))
}

/// 404 unless `store` is a store of the caller's company (accessible or not).
async fn require_any_store(conn: &mut sqlx::PgConnection, store: Uuid) -> Inventory<StoreRef> {
    directory::store(conn, store)
        .await?
        .ok_or_else(|| InventoryError::not_found("store", store))
}

/// Receives units at the destination. A code already received is a no-op;
/// a code that isn't in this transfer is a 409 naming it.
pub(crate) async fn receive_units(
    deps: &InventoryDeps,
    proof: &StockProof,
    id: Uuid,
    unit_codes: &[&str],
) -> Inventory<Transfer> {
    let codes = parse_unit_codes(unit_codes)?;
    let codes: Vec<String> = codes.iter().map(|c| c.as_str().to_owned()).collect();
    let mut tx = begin(deps, proof.context()).await?;
    let destination = lock_open(&mut tx, id).await?;
    let lines = transfers::lines(tx.conn(), id, Some(&codes)).await?;
    if let Some(outside) = codes.iter().find(|c| !lines.iter().any(|l| &l.code == *c)) {
        return Err(InventoryError::NotInTransfer(outside.clone()));
    }
    transfers::receive(tx.conn(), (id, destination), &codes).await?;
    let view = transfer_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Completes the transfer: units still in transit go back to the origin
/// (`return`) or are written off there as lost (`lost`); with none left,
/// `missing` may be omitted. Completing twice: the database's SSTRF (409);
/// units left and no `missing`: SSTRM (422).
pub(crate) async fn complete_transfer(
    deps: &InventoryDeps,
    proof: &StockProof,
    id: Uuid,
    missing: Option<&str>,
) -> Inventory<Transfer> {
    let missing = missing.map(TransferMissing::parse).transpose()?;
    let mut tx = begin(deps, proof.context()).await?;
    if !transfers::complete(tx.conn(), id, missing.map(TransferMissing::as_str)).await? {
        return Err(not_destination(&mut tx, id).await);
    }
    let view = transfer_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Locks an open transfer for its destination's people; returns the
/// destination. Completed = 409 here: a receipt touches no transfer row
/// the database could refuse, and an all-no-op receipt must not pass.
async fn lock_open(tx: &mut TenantTx, id: Uuid) -> Inventory<Uuid> {
    let Some((status, destination)) = transfers::lock(tx.conn(), id).await? else {
        return Err(not_destination(tx, id).await);
    };
    if status != "in_transit" {
        return Err(InventoryError::StateConflict(format!(
            "transfer {id} is already completed"
        )));
    }
    Ok(destination)
}

/// The transfer policy let no row through: visible but not the
/// destination's (the caller is on the origin's side only) = 403,
/// invisible = 404.
async fn not_destination(tx: &mut TenantTx, id: Uuid) -> InventoryError {
    match transfers::header(tx.conn(), id).await {
        Ok(Some(row)) => InventoryError::NotDestination(row.to_name),
        Ok(None) => InventoryError::not_found("transfer", id),
        Err(error) => error,
    }
}

pub(crate) async fn show_transfer(
    deps: &InventoryDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Inventory<Transfer> {
    let mut tx = begin(deps, auth).await?;
    let view = transfer_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

/// One page of the transfers the caller can see, newest first.
pub(crate) async fn list_transfers(
    deps: &InventoryDeps,
    auth: &AuthContext,
    query: TransferListQuery<'_>,
) -> Inventory<TransferPage> {
    let after: Option<(i64, Uuid)> = cursor::decode(query.cursor)?;
    let mut tx = begin(deps, auth).await?;
    if let Some(store) = query.store_id {
        require_store(tx.conn(), store).await?;
    }
    let limit = i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX);
    let page = transfer_page(&mut tx, &query, after, limit).await?;
    tx.commit().await?;
    Ok(page)
}

/// Every active store of the company: where a transfer may go, including
/// stores the caller can't access.
pub(crate) async fn destinations(
    deps: &InventoryDeps,
    auth: &AuthContext,
) -> Inventory<Vec<StoreRef>> {
    let mut tx = begin(deps, auth).await?;
    let stores = directory::active_stores(tx.conn()).await?;
    tx.commit().await?;
    Ok(stores)
}
