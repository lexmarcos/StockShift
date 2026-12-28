//! Locking the units a document takes (write-off, transfer) and explaining
//! the database's refusal unit by unit. The unit guard (migrations
//! 0014–0017, 0027) is the rule; this only names which unit and why.

use std::collections::BTreeSet;

use inventory_domain::{UnitChange, UnitCode, UnitStatus};
use platform::db::TenantTx;
use time::OffsetDateTime;
use uuid::Uuid;

use super::error::{Inventory, InventoryError};
use super::views::calendar_date;
use crate::infra::write_offs::{self, LockedUnit};

const UNIT_TRANSITION: &str = "SSUNT";
const WRITE_OFF_STORE_FKEY: &str = "units_write_off_store_fkey";

/// What a document does to its units, for locking and for messages.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Taking {
    pub change: UnitChange,
    /// "written off", "transferred": completes "unit X can't be …".
    pub action: &'static str,
    /// The store the units must be in stock in.
    pub store: Uuid,
    /// The injected clock's instant, the one on the document's row:
    /// reservations are judged on it.
    pub at: OffsetDateTime,
}

/// Locks every unit of `codes` (in code order, so overlapping documents
/// queue instead of deadlocking). A code the caller sees but can't lock
/// (a unit in transit the store policy lets them read, not move) is
/// explained like any refusal; a code they can't see at all is a 404.
pub(crate) async fn lock_units(
    tx: &mut TenantTx,
    codes: &[UnitCode],
    taking: Taking,
) -> Inventory<Vec<LockedUnit>> {
    let codes: Vec<String> = codes.iter().map(|c| c.as_str().to_owned()).collect();
    let locked = write_offs::lock_units(tx.conn(), &codes, taking.at).await?;
    let Some(missing) = codes
        .iter()
        .find(|code| !locked.iter().any(|unit| &unit.code == *code))
    else {
        return Ok(locked);
    };
    let seen = write_offs::visible_unit(tx.conn(), missing).await?;
    Err(seen
        .and_then(|unit| why_unavailable(&unit, taking))
        .unwrap_or_else(|| InventoryError::not_found("unit", missing)))
}

/// Whether a repeated request names exactly the units its document recorded;
/// the order they were given in says nothing.
pub(crate) fn same_codes(asked: &[UnitCode], recorded: impl IntoIterator<Item = String>) -> bool {
    let recorded: BTreeSet<String> = recorded.into_iter().collect();
    // Neither side repeats a code (parse_unit_codes; one line per unit).
    asked.len() == recorded.len() && asked.iter().all(|code| recorded.contains(code.as_str()))
}

/// Turns the database's refusal into "unit X can't be …: why". Anything
/// else, or a refusal no locked unit explains, passes through unchanged.
pub(crate) fn explain(error: sqlx::Error, locked: &[LockedUnit], taking: Taking) -> InventoryError {
    let refused = error.as_database_error().is_some_and(|db| {
        db.code().as_deref() == Some(UNIT_TRANSITION)
            || db.constraint() == Some(WRITE_OFF_STORE_FKEY)
    });
    if !refused {
        return error.into();
    }
    locked
        .iter()
        .find_map(|unit| why_unavailable(unit, taking))
        .unwrap_or_else(|| error.into())
}

fn why_unavailable(unit: &LockedUnit, taking: Taking) -> Option<InventoryError> {
    Some(InventoryError::UnitUnavailable {
        code: unit.code.clone(),
        action: taking.action,
        why: why_not(unit, taking)?,
    })
}

/// Why `unit` can't make `taking`'s change in its store: "already sold",
/// "in another store", "reserved by a payment link until 2026-12-17T15:10:00Z".
pub(crate) fn why_not(unit: &LockedUnit, taking: Taking) -> Option<String> {
    match UnitStatus::parse(&unit.status).map(|status| status.apply(taking.change)) {
        Ok(Err(unavailable)) => Some(unavailable.to_string()),
        Ok(Ok(_)) if unit.store_id != Some(taking.store) => Some("in another store".to_owned()),
        Ok(Ok(_)) => unit.held_until.map(reserved_until),
        _ => None,
    }
}

/// In UTC, to the second: `inventory_utc_text`'s form (migration 0026).
pub(crate) fn reserved_until(until: OffsetDateTime) -> String {
    let until = until.to_offset(time::UtcOffset::UTC);
    let (date, time) = (calendar_date::format(until.date()), until.time());
    format!(
        "reserved by a payment link until {date}T{:02}:{:02}:{:02}Z",
        time.hour(),
        time.minute(),
        time.second()
    )
}
