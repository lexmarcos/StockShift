//! Write-offs (baixas): units leave stock without a sale, with a reason.
//! Idempotent by key and content, like entries
//! (`bin/server/tests/stock_replays.rs`). The database refuses any unit that
//! isn't in stock in the write-off's store, or that a payment link reserves
//! (unit guard + foreign key, 0014, 0027); Rust only explains which unit
//! and why.

use inventory_domain::{UnitChange, WriteOffRequest, parse_write_off};
use platform::db::TenantTx;
use uuid::Uuid;

use super::entries::{Outcome, StockProof};
use super::error::{Inventory, InventoryError};
use super::stores::require_store;
use super::unit_locks::{Taking, explain, lock_units, same_codes};
use super::units::reason_view;
use super::views::{WriteOff, WrittenOffUnit};
use super::{InventoryDeps, begin};
use crate::infra::write_offs::{self, WriteOffRow};

pub(crate) struct NewWriteOff<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub unit_codes: Vec<&'a str>,
    pub reason: &'a str,
    pub note: Option<&'a str>,
}

pub(crate) async fn create_write_off(
    deps: &InventoryDeps,
    proof: &StockProof,
    input: NewWriteOff<'_>,
) -> Inventory<Outcome<WriteOff>> {
    let asked = Asked::parse(input)?;
    let (key, store, request) = (asked.key, asked.store, &asked.request);
    let mut tx = begin(deps, proof.context()).await?;
    // Before every other check: a repeat is answered even if the store was
    // archived since.
    if let Some(existing) = write_offs::by_key(tx.conn(), key).await? {
        return replay(tx, existing, &asked).await;
    }
    require_store(tx.conn(), store).await?;
    let id = Uuid::now_v7();
    let at = deps.clock.now();
    let header = (id, store, key);
    let details = (
        request.reason.as_str(),
        request.note.as_ref().map(|n| n.as_str()),
    );
    if !write_offs::insert(tx.conn(), proof.context().tenant_id(), header, details, at).await? {
        // Taken while this one waited, or by one the caller can't see.
        let existing = write_offs::by_key(tx.conn(), key).await?;
        let existing = existing.ok_or(InventoryError::KeyReused(key))?;
        return replay(tx, existing, &asked).await;
    }
    let taking = Taking {
        change: UnitChange::WriteOff,
        action: "written off",
        store,
        at,
    };
    let locked = lock_units(&mut tx, &request.codes, taking).await?;
    let ids: Vec<Uuid> = locked.iter().map(|unit| unit.id).collect();
    if let Err(error) = write_offs::take_units(tx.conn(), id, &ids).await {
        return Err(explain(error, &locked, taking));
    }
    let view = view(row(&mut tx, id).await?)?;
    tx.commit().await?;
    Ok(Outcome::Created(view))
}

/// `NewWriteOff` once its text parsed. Taken apart without `..` here and in
/// `made`: a new field is compared or it doesn't compile.
struct Asked {
    store: Uuid,
    key: Uuid,
    request: WriteOffRequest,
}

impl Asked {
    fn parse(input: NewWriteOff<'_>) -> Inventory<Self> {
        let NewWriteOff {
            store_id,
            idempotency_key,
            unit_codes,
            reason,
            note,
        } = input;
        Ok(Self {
            store: store_id,
            key: idempotency_key,
            request: parse_write_off(&unit_codes, reason, note)?,
        })
    }

    /// Whether this request made `row`: a unit written off stays in it.
    fn made(&self, row: &WriteOffRow) -> bool {
        let Self {
            store,
            key: _,
            request:
                WriteOffRequest {
                    codes,
                    reason,
                    note,
                },
        } = self;
        row.store_id == *store
            && row.reason == reason.as_str()
            && row.note.as_deref() == note.as_ref().map(|n| n.as_str())
            && same_codes(codes, row.codes.iter().cloned())
    }
}

/// The key's write-off `id`, if `asked` is the request that made it;
/// otherwise a 409 naming it.
async fn replay(mut tx: TenantTx, id: Uuid, asked: &Asked) -> Inventory<Outcome<WriteOff>> {
    let row = row(&mut tx, id).await?;
    if !asked.made(&row) {
        return Err(InventoryError::KeyMade {
            key: asked.key,
            made: "write-off",
            id,
        });
    }
    tx.commit().await?;
    Ok(Outcome::Replayed(view(row)?))
}

async fn row(tx: &mut TenantTx, id: Uuid) -> Inventory<WriteOffRow> {
    write_offs::row(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("write-off", id))
}

fn view(row: WriteOffRow) -> Inventory<WriteOff> {
    let units = row
        .codes
        .into_iter()
        .map(|code| WrittenOffUnit { code })
        .collect();
    Ok(WriteOff {
        id: row.id,
        reason: reason_view(&row.reason)?,
        units,
    })
}
