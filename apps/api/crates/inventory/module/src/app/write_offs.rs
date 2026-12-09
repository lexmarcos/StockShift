//! Write-offs (baixas): units leave stock without a sale, with a reason.
//! Idempotent by key, like entries. The database refuses any unit that
//! isn't in stock in the write-off's store (unit guard + foreign key,
//! 0014); Rust only explains which unit and why.

use inventory_domain::{UnitStatus, parse_write_off};
use platform::db::TenantTx;
use uuid::Uuid;

use super::entries::{Outcome, StockProof};
use super::error::{Inventory, InventoryError};
use super::stores::require_store;
use super::units::reason_view;
use super::views::{WriteOff, WrittenOffUnit};
use super::{InventoryDeps, begin};
use crate::infra::write_offs::{self, LockedUnit};

const UNIT_TRANSITION: &str = "SSUNT";
const WRITE_OFF_STORE_FKEY: &str = "units_write_off_store_fkey";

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
    let header = (id, input.store_id, input.idempotency_key);
    let details = (
        request.reason.as_str(),
        request.note.as_ref().map(|n| n.as_str()),
    );
    if !write_offs::insert(tx.conn(), proof.context().tenant_id(), header, details).await? {
        return replay(tx, input.idempotency_key).await;
    }
    let codes: Vec<String> = request
        .codes
        .iter()
        .map(|code| code.as_str().to_owned())
        .collect();
    let locked = write_offs::lock_units(tx.conn(), &codes).await?;
    if let Some(missing) = codes
        .iter()
        .find(|code| !locked.iter().any(|unit| &unit.code == *code))
    {
        return Err(InventoryError::not_found("unit", missing));
    }
    let ids: Vec<Uuid> = locked.iter().map(|unit| unit.id).collect();
    if let Err(error) = write_offs::take_units(tx.conn(), id, &ids).await {
        return Err(explain(error, &locked, input.store_id));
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

/// Turns the database's refusal into "unit X: why". Anything else, or a
/// refusal no locked unit explains, passes through unchanged.
fn explain(error: sqlx::Error, locked: &[LockedUnit], store: Uuid) -> InventoryError {
    let refused = error.as_database_error().is_some_and(|db| {
        db.code().as_deref() == Some(UNIT_TRANSITION)
            || db.constraint() == Some(WRITE_OFF_STORE_FKEY)
    });
    if !refused {
        return error.into();
    }
    locked
        .iter()
        .find_map(|unit| why_unavailable(unit, store))
        .unwrap_or_else(|| error.into())
}

fn why_unavailable(unit: &LockedUnit, store: Uuid) -> Option<InventoryError> {
    let why = match UnitStatus::parse(&unit.status).map(UnitStatus::write_off) {
        Ok(Err(unavailable)) => unavailable.to_string(),
        Ok(Ok(_)) if unit.store_id != Some(store) => "in another store".to_owned(),
        _ => return None,
    };
    Some(InventoryError::UnitUnavailable {
        code: unit.code.clone(),
        why,
    })
}
