//! Looking a unit up by its printed code (scanned QR or typed).

use catalog::UserRef;
use inventory_domain::{UnitCode, UnitStatus};
use platform::auth::AuthContext;
use platform::auth::cost::CostSight;
use platform::db::DbError;

use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::views::{
    Lot, Movement, MovementKind, MovementReference, ReferenceKind, StoreRef, UnitDetail,
    UnitStatusView, WriteOffReason,
};
use super::{InventoryDeps, begin};
use crate::infra::units::{self, MovementRow, UnitRow};

/// `raw` with or without `SS1:`; malformed or a bad check character → 422,
/// unknown or in a store the caller can't access → 404.
pub(crate) async fn lookup_unit(
    deps: &InventoryDeps,
    auth: &AuthContext,
    raw: &str,
) -> Inventory<UnitDetail> {
    let code = UnitCode::parse(raw).map_err(inventory_domain::InventoryRuleError::from)?;
    let mut tx = begin(deps, auth).await?;
    let unit = units::by_code(tx.conn(), code.as_str(), deps.clock.now())
        .await?
        .ok_or_else(|| InventoryError::not_found("unit", &code))?;
    let variants = Variants::load(&mut tx, &[unit.variant_id]).await?;
    let history = units::history(tx.conn(), unit.id).await?;
    tx.commit().await?;
    let facts = variants.facts(unit.variant_id)?;
    let history = history
        .into_iter()
        .map(movement)
        .collect::<Inventory<_>>()?;
    Ok(UnitDetail {
        status: status_view(&unit.status)?,
        store: store_ref(unit.store_id, unit.store_name.clone()),
        sale_price_cents: unit.price_override.unwrap_or(facts.sale_price_cents),
        variant: facts.reference.clone(),
        lot: lot(&unit),
        expired: unit.expired,
        cost_cents: CostSight::of(auth).show(unit.cost_cents),
        received_at: unit.received_at,
        code: unit.code,
        history,
    })
}

fn lot(unit: &UnitRow) -> Lot {
    Lot {
        id: unit.lot_id,
        code: unit.lot_code.clone(),
        expires_on: unit.expires_on,
    }
}

fn store_ref(id: Option<uuid::Uuid>, name: Option<String>) -> Option<StoreRef> {
    Some(StoreRef {
        id: id?,
        name: name?,
    })
}

/// A stored write-off reason as the API shows it.
pub(crate) fn reason_view(raw: &str) -> Inventory<WriteOffReason> {
    let reason = inventory_domain::WriteOffReason::parse(raw)
        .map_err(|_| corrupt("write-off reason", raw))?;
    Ok(reason.into())
}

/// A stored value outside its CHECK: the database and this code disagree.
pub(crate) fn corrupt(what: &str, value: &str) -> InventoryError {
    InventoryError::Db(DbError::Corrupt(format!(
        "unknown {what} {value:?} in the database"
    )))
}

pub(crate) fn status_view(raw: &str) -> Inventory<UnitStatusView> {
    let status = UnitStatus::parse(raw).map_err(|_| corrupt("unit status", raw))?;
    Ok(match status {
        UnitStatus::InStock => UnitStatusView::InStock,
        UnitStatus::InTransit => UnitStatusView::InTransit,
        UnitStatus::Sold => UnitStatusView::Sold,
        UnitStatus::WrittenOff => UnitStatusView::WrittenOff,
    })
}

fn movement_kind(raw: &str) -> Inventory<MovementKind> {
    Ok(match raw {
        "received" => MovementKind::Received,
        "written_off" => MovementKind::WrittenOff,
        "transferred_out" => MovementKind::TransferredOut,
        "transferred_in" => MovementKind::TransferredIn,
        "transfer_returned" => MovementKind::TransferReturned,
        "sold" => MovementKind::Sold,
        "returned" => MovementKind::Returned,
        "count_adjusted" => MovementKind::CountAdjusted,
        other => return Err(corrupt("movement kind", other)),
    })
}

fn reference_kind(raw: &str) -> Inventory<ReferenceKind> {
    Ok(match raw {
        "entry" => ReferenceKind::Entry,
        "write_off" => ReferenceKind::WriteOff,
        "transfer" => ReferenceKind::Transfer,
        "sale" => ReferenceKind::Sale,
        "count" => ReferenceKind::Count,
        other => return Err(corrupt("movement reference", other)),
    })
}

fn movement(row: MovementRow) -> Inventory<Movement> {
    let reference = match (row.reference_kind.as_deref(), row.reference_id) {
        (Some(kind), Some(id)) => Some(MovementReference {
            kind: reference_kind(kind)?,
            id,
        }),
        _ => None,
    };
    Ok(Movement {
        kind: movement_kind(&row.kind)?,
        at: row.at,
        by: UserRef {
            id: row.by_user,
            display_name: row.by_name,
        },
        from_store: store_ref(row.from_store, row.from_name),
        to_store: store_ref(row.to_store, row.to_name),
        reference,
        reason: row.reason.as_deref().map(reason_view).transpose()?,
        note: row.note,
    })
}
