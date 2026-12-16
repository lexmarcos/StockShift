//! Write-offs (baixas): units leave stock without a sale, with a reason.
//! Idempotent by key, like entries. The database refuses any unit that
//! isn't in stock in the write-off's store, or that a payment link reserves
//! (unit guard + foreign key, 0014, 0027); Rust only explains which unit
//! and why.

use inventory_domain::{UnitChange, parse_write_off};
use platform::db::TenantTx;
use uuid::Uuid;

use super::entries::{Outcome, StockProof};
use super::error::{Inventory, InventoryError};
use super::stores::require_store;
use super::unit_locks::{Taking, explain, lock_units};
use super::units::reason_view;
use super::views::{WriteOff, WrittenOffUnit};
use super::{InventoryDeps, begin};
use crate::infra::write_offs;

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
    let request = parse_write_off(&input.unit_codes, input.reason, input.note)?;
    let mut tx = begin(deps, proof.context()).await?;
    require_store(tx.conn(), input.store_id).await?;
    let id = Uuid::now_v7();
    let at = deps.clock.now();
    let header = (id, input.store_id, input.idempotency_key);
    let details = (
        request.reason.as_str(),
        request.note.as_ref().map(|n| n.as_str()),
    );
    if !write_offs::insert(tx.conn(), proof.context().tenant_id(), header, details, at).await? {
        return replay(tx, input.idempotency_key).await;
    }
    let taking = Taking {
        change: UnitChange::WriteOff,
        action: "written off",
        store: input.store_id,
        at,
    };
    let locked = lock_units(&mut tx, &request.codes, taking).await?;
    let ids: Vec<Uuid> = locked.iter().map(|unit| unit.id).collect();
    if let Err(error) = write_offs::take_units(tx.conn(), id, &ids).await {
        return Err(explain(error, &locked, taking));
    }
    let view = view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(view))
}

async fn replay(mut tx: TenantTx, key: Uuid) -> Inventory<Outcome<WriteOff>> {
    let existing = write_offs::by_key(tx.conn(), key)
        .await?
        .ok_or(InventoryError::KeyReused(key))?;
    let view = view(&mut tx, existing).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(view))
}

async fn view(tx: &mut TenantTx, id: Uuid) -> Inventory<WriteOff> {
    let (reason, codes) = write_offs::view(tx.conn(), id)
        .await?
        .ok_or_else(|| InventoryError::not_found("write-off", id))?;
    let units = codes
        .into_iter()
        .map(|code| WrittenOffUnit { code })
        .collect();
    Ok(WriteOff {
        id,
        reason: reason_view(&reason)?,
        units,
    })
}
