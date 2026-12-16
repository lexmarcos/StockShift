//! What InfinitePay's app brings back, relayed by whatever browser it
//! opened: on an iPhone that is Safari, where the seller may not be logged
//! in. So there is no session here, and the answer is the same whether the
//! reference exists, expired, was already used or is unknown. The codes go
//! to the charge and nothing else changes: a return never means paid.
//!
//! Order: the return is claimed first and committed (429 over the limit),
//! so malformed ones count too, then checked (422), then recorded. Nothing
//! here logs the reference or the codes.

use std::net::IpAddr;
use std::time::Duration;

use platform::db::{Database, DbError, NoTenantTx};
use sales_domain::{OrderRef, ReturnCodes};
use time::OffsetDateTime;
use uuid::Uuid;

use super::SalesDeps;
use super::error::{Sales, SalesError};
use crate::infra::charge_returns;

/// Returns per client IP per [`CHARGE_RETURN_WINDOW`]: one every 30 s for
/// an hour, far above both shops charging behind one address, and far
/// below what guessing a 95-bit reference would take.
pub const CHARGE_RETURNS_PER_IP: i32 = 120;
pub const CHARGE_RETURN_WINDOW: Duration = Duration::from_secs(60 * 60);
/// How long the counted returns are kept before the server's pruning task
/// deletes them.
pub const CHARGE_RETURN_RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

// Pruning must never delete rows the limit still counts.
const _: () = assert!(CHARGE_RETURN_RETENTION.as_secs() > CHARGE_RETURN_WINDOW.as_secs());

pub(crate) struct ChargeReturn<'a> {
    pub order_ref: &'a str,
    pub nsu: Uuid,
    pub aut: &'a str,
    pub card_brand: Option<&'a str>,
}

pub(crate) async fn record_return(
    deps: &SalesDeps,
    ip: IpAddr,
    input: ChargeReturn<'_>,
) -> Sales<()> {
    claim(&deps.db, ip).await?;
    let order_ref = OrderRef::parse(input.order_ref)?;
    let codes = ReturnCodes::parse(input.aut, input.card_brand)?;
    let mut tx = NoTenantTx::begin(&deps.db).await?;
    let found = (input.nsu, &codes);
    charge_returns::record(tx.conn(), &order_ref, found, deps.clock.now()).await?;
    tx.commit().await?;
    Ok(())
}

async fn claim(db: &Database, ip: IpAddr) -> Sales<()> {
    let mut tx = NoTenantTx::begin(db).await?;
    let limit = (CHARGE_RETURN_WINDOW, CHARGE_RETURNS_PER_IP);
    if !charge_returns::claim(tx.conn(), ip, limit).await? {
        return Err(SalesError::TooManyReturns);
    }
    tx.commit().await?;
    Ok(())
}

/// Deletes the counted returns older than [`CHARGE_RETURN_RETENTION`]
/// before `now`. Run periodically by the server; returns how many went.
///
/// ```ignore
/// let deleted = sales::prune_charge_returns(&db, clock.now()).await?;
/// ```
pub async fn prune_charge_returns(db: &Database, now: OffsetDateTime) -> Result<i64, DbError> {
    let mut tx = NoTenantTx::begin(db).await?;
    let deleted = charge_returns::prune(tx.conn(), now - CHARGE_RETURN_RETENTION).await?;
    tx.commit().await?;
    Ok(deleted)
}
