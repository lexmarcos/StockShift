//! Selling units, for the sales module. Only inventory writes stock: sales
//! calls these inside its own `TenantTx`, and the unit guard (migrations
//! 0022, 0027, 0033) is the rule — a unit is sold only into a live sale of its
//! store, not expired on the sale's date nor reserved by a payment link,
//! and goes back only once that sale is cancelled. Rust explains a refusal unit by unit, never pre-checks it.
//!
//! Lock order: units in code order (like write-offs, transfers and counts).
//! Cancelling locks the sale row before calling [`return_sold_units`].

use std::collections::HashMap;

use catalog::VariantRef;
use inventory_domain::{UnitChange, UnitCode};
use kernel::Money;
use platform::auth::cost::CostCents;
use platform::db::{DbError, TenantTx};
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::stores::require_store;
use super::unit_locks::{Taking, explain, lock_units, reserved_until, why_not};
use super::units::corrupt;
use super::views::{Lot, calendar_date};
use crate::infra::selling::{self, SaleUnitRow};
use crate::infra::write_offs::LockedUnit;

const UNIT_TRANSITION: &str = "SSUNT";

/// A unit as the selling screen and a sale line need it.
#[derive(Debug, Clone)]
pub struct SaleUnit {
    pub unit_id: Uuid,
    pub code: String,
    pub variant: VariantRef,
    pub lot: Lot,
    /// The selling store's effective price now: its override, or the catalog's.
    pub price: Money,
    pub cost: CostCents,
    /// Why it can't be sold in the selling store ("already sold", "in
    /// another store", "expired on 2026-12-01", "reserved by a payment link
    /// until 2026-12-17T15:10:00Z"), if so.
    pub refusal: Option<String>,
}

/// Why selling (or looking a unit up to sell it) failed.
#[derive(Debug, thiserror::Error)]
pub enum SellingError {
    #[error("{resource} {id} not found")]
    NotFound { resource: &'static str, id: String },
    #[error("unit {code} can't be sold: {why}")]
    Unavailable { code: String, why: String },
    /// The database refused a stock change (e.g. returning units into an
    /// archived store); its message names the row.
    #[error("{0}")]
    Conflict(String),
    #[error(transparent)]
    Db(DbError),
}

impl From<InventoryError> for SellingError {
    fn from(error: InventoryError) -> Self {
        match error {
            InventoryError::NotFound { resource, id } => Self::NotFound { resource, id },
            InventoryError::UnitUnavailable { code, why, .. } => Self::Unavailable { code, why },
            InventoryError::StateConflict(message) => Self::Conflict(message),
            InventoryError::Db(db) => Self::Db(db),
            other => Self::Db(DbError::Corrupt(other.to_string())),
        }
    }
}

/// When a sale is recorded (`at`, the injected clock's instant: judges
/// reservations) and the day it was made (`on`, which may be earlier:
/// judges expiry).
#[derive(Debug, Clone, Copy)]
pub struct SaleTime {
    pub at: OffsetDateTime,
    pub on: Date,
}

/// Units locked for a sale in one store, read under the lock.
#[derive(Debug)]
pub struct UnitsForSale {
    taking: Taking,
    units: Vec<SaleUnit>,
    locked: Vec<LockedUnit>,
}

fn selling_in(store: Uuid, at: OffsetDateTime) -> Taking {
    Taking {
        change: UnitChange::Sell,
        action: "sold",
        store,
        at,
    }
}

/// Locks the units of `codes` in code order (so overlapping sales, write-offs,
/// transfers and counts queue instead of deadlocking) and reads them as sold
/// in `store` at `time`. Unknown or invisible codes → 404; the store must be visible.
///
/// ```ignore
/// let units = inventory::lock_units_for_sale(&mut tx, store, &codes, time).await?;
/// // insert the sale row, then:
/// let sold = units.sell(&mut tx, sale_id).await?;
/// ```
pub async fn lock_units_for_sale(
    tx: &mut TenantTx,
    store: Uuid,
    codes: &[UnitCode],
    time: SaleTime,
) -> Result<UnitsForSale, SellingError> {
    require_store(tx.conn(), store).await?;
    let taking = selling_in(store, time.at);
    let locked = lock_units(tx, codes, taking).await?;
    let units = sale_units(tx, store, codes, time).await?;
    Ok(UnitsForSale {
        taking,
        units,
        locked,
    })
}

impl UnitsForSale {
    /// In code order.
    pub fn units(&self) -> &[SaleUnit] {
        &self.units
    }

    /// Sells every unit into `sale` (a live sale of this store, inserted in
    /// this transaction). A refusal names the first unit that can't be sold
    /// and why (409).
    pub async fn sell(self, tx: &mut TenantTx, sale: Uuid) -> Result<Vec<SaleUnit>, SellingError> {
        let ids: Vec<Uuid> = self.units.iter().map(|unit| unit.unit_id).collect();
        match selling::sell(tx.conn(), sale, &ids).await {
            Ok(()) => Ok(self.units),
            Err(error) => Err(self.explain(error)),
        }
    }

    /// What the database refused (SSUNT) as the first unit that can't be
    /// sold and why; any other error unchanged. Also for a document that
    /// reserves the units to sell them later.
    ///
    /// ```ignore
    /// links::insert_units(&mut tx, &link, units.units()).await.map_err(|e| units.explain(e))?;
    /// ```
    pub fn explain(&self, error: sqlx::Error) -> SellingError {
        let refused = error
            .as_database_error()
            .is_some_and(|db| db.code().as_deref() == Some(UNIT_TRANSITION));
        let first = self.units.iter().find_map(|unit| {
            let why = unit.refusal.clone()?;
            Some(SellingError::Unavailable {
                code: unit.code.clone(),
                why,
            })
        });
        match first {
            Some(unavailable) if refused => unavailable,
            _ => explain(error, &self.locked, self.taking).into(),
        }
    }
}

/// One unit as it would sell in `store` at `time`, without locking it: what
/// the selling screen shows after a scan. Unknown or invisible → 404.
///
/// ```ignore
/// let unit = inventory::unit_for_sale(&mut tx, store, &code, time).await?;
/// ```
pub async fn unit_for_sale(
    tx: &mut TenantTx,
    store: Uuid,
    code: &UnitCode,
    time: SaleTime,
) -> Result<SaleUnit, SellingError> {
    require_store(tx.conn(), store).await?;
    let units = sale_units(tx, store, std::slice::from_ref(code), time).await?;
    let unit = units.into_iter().next();
    Ok(unit.ok_or_else(|| InventoryError::not_found("unit", code))?)
}

/// Puts every unit `sale` sold back in stock in its store, locked in code
/// order; returns their codes. The caller has already cancelled the sale in
/// this transaction (its row lock comes first: sale → units).
///
/// ```ignore
/// let codes = inventory::return_sold_units(&mut tx, sale_id).await?;
/// ```
pub async fn return_sold_units(tx: &mut TenantTx, sale: Uuid) -> Result<Vec<String>, SellingError> {
    let locked = selling::lock_sold(tx.conn(), sale).await?;
    let ids: Vec<Uuid> = locked.iter().map(|(id, _)| *id).collect();
    selling::unsell(tx.conn(), &ids).await?;
    Ok(locked.into_iter().map(|(_, code)| code).collect())
}

/// The visible lots among `ids`, keyed by id (sale lines name theirs).
///
/// ```ignore
/// let lots = inventory::lots(&mut tx, &[lot_id]).await?;
/// ```
pub async fn lots(tx: &mut TenantTx, ids: &[Uuid]) -> Result<HashMap<Uuid, Lot>, SellingError> {
    let rows = selling::lots(tx.conn(), ids).await?;
    let lots = rows.into_iter().map(|(id, code, expires_on)| {
        (
            id,
            Lot {
                id,
                code,
                expires_on,
            },
        )
    });
    Ok(lots.collect())
}

async fn sale_units(
    tx: &mut TenantTx,
    store: Uuid,
    codes: &[UnitCode],
    time: SaleTime,
) -> Inventory<Vec<SaleUnit>> {
    let raw: Vec<String> = codes.iter().map(|c| c.as_str().to_owned()).collect();
    let rows = selling::sale_units(tx.conn(), &raw, store, (time.at, time.on)).await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.variant_id).collect();
    let variants = Variants::load(tx, &ids).await?;
    rows.into_iter()
        .map(|row| sale_unit(row, &variants, selling_in(store, time.at)))
        .collect()
}

fn sale_unit(row: SaleUnitRow, variants: &Variants, taking: Taking) -> Inventory<SaleUnit> {
    let facts = variants.facts(row.variant_id)?;
    let cents = row.price_override.unwrap_or(facts.sale_price_cents);
    let price = Money::from_cents(cents).map_err(|_| corrupt("price", &cents.to_string()))?;
    let refusal = refusal(&row, taking);
    Ok(SaleUnit {
        unit_id: row.id,
        variant: facts.reference.clone(),
        lot: Lot {
            id: row.lot_id,
            code: row.lot_code,
            expires_on: row.expires_on,
        },
        price,
        cost: row.cost_cents,
        refusal,
        code: row.code,
    })
}

/// Status and store first (the same words as a write-off's refusal), then
/// expiry, then a payment link's reservation. Migration 0027's
/// `inventory_sale_refusal` says the same of a paid link's units.
fn refusal(row: &SaleUnitRow, taking: Taking) -> Option<String> {
    let in_place = LockedUnit {
        id: row.id,
        code: row.code.clone(),
        status: row.status.clone(),
        store_id: row.store_id,
        held_until: None,
    };
    why_not(&in_place, taking)
        .or_else(|| {
            let expired_on = row.expires_on.filter(|_| row.expired)?;
            Some(format!("expired on {}", calendar_date::format(expired_on)))
        })
        .or_else(|| row.held_until.map(reserved_until))
}
