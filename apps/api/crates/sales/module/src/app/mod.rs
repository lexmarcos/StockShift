//! Use cases. Writes take a permission proof (`sales.create`, `sales.cancel`;
//! recording what a customer pays towards fiado, card charges and payment
//! links are `sales.create`); reads
//! (sales, customers, accounts, the late list) take `sales.create` or
//! `sales.cancel`. Store scope is never checked
//! here: the database's store policy limits every statement to the caller's
//! stores, and Rust only turns "not visible" into a 404. Costs and profit
//! reach a response only through `platform::auth::cost::CostSight`. The one
//! use case with no proof is InfinitePay's public return (`charge_returns`).

pub(crate) mod accounts;
pub(crate) mod cancel;
pub(crate) mod charge_returns;
pub(crate) mod charge_use;
pub(crate) mod charge_views;
pub(crate) mod charges;
pub(crate) mod customer_views;
pub(crate) mod customers;
pub(crate) mod error;
pub(crate) mod fiado_read;
pub(crate) mod fiado_views;
pub(crate) mod payment_link_decisions;
pub(crate) mod payment_link_read;
pub(crate) mod payment_link_views;
pub(crate) mod payment_links;
pub(crate) mod receiving;
pub(crate) mod sale_read;
pub(crate) mod scan;
pub(crate) mod selling;
pub(crate) mod views;

use std::fmt;
use std::sync::Arc;

use kernel::Clock;
use platform::auth::AuthContext;
use platform::auth::extract::{AnyOf, Authorized};
use platform::auth::permission::require::{SalesCancel, SalesCreate};
use platform::db::{Database, TenantTx};

use crate::gateway::PaymentLinkAccount;
use error::Sales;

pub(crate) type CreateProof = Authorized<SalesCreate>;
pub(crate) type CancelProof = Authorized<SalesCancel>;
pub(crate) type ReadProof = Authorized<AnyOf<SalesCreate, SalesCancel>>;

/// 30 per page, like the other listings.
pub(crate) const PAGE_SIZE: usize = 30;

/// What the sales use cases need. Built by the server from its state, with
/// the inventory's clock: one "now" for expiry everywhere.
#[derive(Clone)]
pub struct SalesDeps {
    pub db: Database,
    /// The sale's instant (`sold_at`): the date expiry is judged on; also
    /// when a customer payment is received and the date installments are
    /// judged late on, and a card charge's `created_at` (its return is taken
    /// for 24 h) or a payment link's, with its deadline.
    pub clock: Arc<dyn Clock>,
    /// Where payment links are made; `None` = charging by link is off.
    pub payment_links: Option<PaymentLinkAccount>,
}

impl fmt::Debug for SalesDeps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SalesDeps").finish_non_exhaustive()
    }
}

/// A transaction acting as `auth` (RLS: their company, their stores).
async fn begin(deps: &SalesDeps, auth: &AuthContext) -> Sales<TenantTx> {
    Ok(TenantTx::begin(&deps.db, auth).await?)
}

/// A write that may have been done before under the same idempotency key.
#[derive(Debug)]
pub(crate) enum Outcome<T> {
    Created(T),
    /// The key was used already: this is what that request created.
    Replayed(T),
}
