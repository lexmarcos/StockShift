//! Use cases. Writes take a permission proof (`stores.manage` or
//! `stock.manage`), and so do the reports (`reports.view`); other reads take
//! the caller's `AuthContext`. Store scope is
//! never checked here: the database's store policy (migration 0013) limits
//! every statement to the caller's stores, and Rust only turns "not
//! visible" into a 404.

pub(crate) mod count_read;
pub(crate) mod count_views;
pub(crate) mod counts;
pub(crate) mod cursor;
pub(crate) mod entries;
pub(crate) mod entry_replay;
pub(crate) mod error;
pub(crate) mod expiring;
pub(crate) mod id_list;
pub(crate) mod last_costs;
pub(crate) mod losses;
pub(crate) mod prices;
pub(crate) mod product_stock;
pub(crate) mod refs;
pub(crate) mod report_views;
pub(crate) mod selling;
pub(crate) mod shelf_stock;
pub(crate) mod stock;
pub(crate) mod stock_value;
pub(crate) mod stores;
pub(crate) mod transfer_read;
pub(crate) mod transfer_views;
pub(crate) mod transfers;
pub(crate) mod unit_locks;
pub(crate) mod units;
pub(crate) mod views;
pub(crate) mod write_offs;

use std::fmt;
use std::sync::Arc;

use kernel::Clock;
use platform::auth::AuthContext;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::ReportsView;
use platform::db::{Database, TenantTx};

use time::Date;
use uuid::Uuid;

use crate::codes::UnitCodeSource;
use crate::infra::local_date::local_date;
use error::Inventory;

pub(crate) type ReportProof = Authorized<ReportsView>;

/// What the inventory use cases need. Built once in the server's `AppState`.
#[derive(Clone)]
pub struct InventoryDeps {
    pub db: Database,
    /// "Today" for expiry (America/Fortaleza): its instant goes to the
    /// database as a parameter, so tests pin it with a `FixedClock`.
    pub clock: Arc<dyn Clock>,
    pub codes: Arc<dyn UnitCodeSource>,
}

impl fmt::Debug for InventoryDeps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InventoryDeps").finish_non_exhaustive()
    }
}

/// A transaction acting as `auth` (RLS: their company, their stores).
async fn begin(deps: &InventoryDeps, auth: &AuthContext) -> Inventory<TenantTx> {
    Ok(TenantTx::begin(&deps.db, auth).await?)
}

/// A report's transaction, with today's date in America/Fortaleza: over the
/// caller's stores, or one of them (404 when they can't access it).
async fn begin_report(
    deps: &InventoryDeps,
    proof: &ReportProof,
    store: Option<Uuid>,
) -> Inventory<(TenantTx, Date)> {
    let mut tx = begin(deps, proof.context()).await?;
    if let Some(store) = store {
        stores::require_store(tx.conn(), store).await?;
    }
    let today = local_date(tx.conn(), deps.clock.now()).await?;
    Ok((tx, today))
}
