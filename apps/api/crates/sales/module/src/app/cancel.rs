//! Cancelling a whole sale: its units go back in stock in its store and the
//! money received is refunded, by method, summing to what was received
//! (payments but fiado, plus what customer payments settled of its
//! installments; the database voids the installments, 0024).
//!
//! Lock order: the sale row first (the UPDATE to cancelled: a second cancel
//! queues behind it, then the guard refuses it, SSSAL 409), then, for a
//! sale with installments, the customer's lock (taken by the voiding
//! trigger in that UPDATE: what was received is read after it), then its
//! units in code order (inventory's `return_sold_units`).

use kernel::Money;
use platform::db::TenantTx;
use sales_domain::{Payment, RawPayment, SaleStatus, parse_note, parse_refunds, settle_refunds};
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::sale_read::sale_view;
use super::views::Sale;
use super::{CancelProof, SalesDeps, begin};
use crate::infra::sales;

pub(crate) struct Cancel<'a> {
    pub refunds: Vec<RawPayment<'a>>,
    pub reason: Option<&'a str>,
}

pub(crate) async fn cancel_sale(
    deps: &SalesDeps,
    proof: &CancelProof,
    id: Uuid,
    input: Cancel<'_>,
) -> Sales<Sale> {
    let refunds = parse_refunds(&input.refunds)?;
    let reason = parse_note("reason", input.reason)?;
    let mut tx = begin(deps, proof.context()).await?;
    let change = (
        SaleStatus::Cancelled.as_str(),
        reason.as_ref().map(|r| r.as_str()),
    );
    if !sales::cancel(tx.conn(), id, change).await? {
        return Err(SalesError::not_found("sale", id));
    }
    give_back(&mut tx, proof, id, &refunds).await?;
    let sale = sale_view(&mut tx, id, deps.clock.now()).await?;
    tx.commit().await?;
    Ok(sale)
}

/// Refunds must match what was received; the units go back in stock.
async fn give_back(
    tx: &mut TenantTx,
    proof: &CancelProof,
    id: Uuid,
    refunds: &[Payment],
) -> Sales<()> {
    let received = sales::received(tx.conn(), id).await?;
    let received = Money::from_cents(received)
        .map_err(|_| SalesError::Invalid(format!("sale {id} received {received} cents")))?;
    settle_refunds(received, refunds)?;
    inventory::return_sold_units(tx, id).await?;
    let store = sales::store_of(tx.conn(), id)
        .await?
        .ok_or_else(|| SalesError::not_found("sale", id))?;
    let tenant = proof.context().tenant_id();
    sales::insert_refunds(tx.conn(), tenant, (id, store), refunds).await
}
