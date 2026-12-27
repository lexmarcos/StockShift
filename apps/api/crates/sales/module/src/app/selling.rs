//! Making a sale: units in stock in one store, priced by the server (the
//! store's effective price now), discount on the total, payments summing to
//! it, at most one of them fiado (its installments are written by the
//! database from its terms). Idempotent by key: the same request again
//! returns the sale it made (200), judged before the date's range: a request
//! repeated days later still finds its sale. Another request with the key is
//! refused (`sale_replay`).
//!
//! A sale may be typed in late: `sold_on` is the day it was made (0033),
//! which judges expiry and fiado's first due date; `sold_at` is always now.
//!
//! Order: the units are locked first (in code order, by inventory), so a
//! repeat of a request still in flight waits for it on the same units and
//! then finds its sale by key (another request, on other units, waits on the
//! key itself, at the insert); then the card charges it is paid with are
//! locked and checked (`charge_use`), the totals, the sale row (ON CONFLICT
//! DO NOTHING on the key), the sell change (the unit guard refuses what
//! can't be sold, inventory names the unit), the lines and the payments.
//! The database checks it all adds up at commit.

use inventory::{SaleTime, UnitsForSale};
use platform::db::TenantTx;
use sales_domain::{BusinessDate, Discount, RawPayment, SaleTotals, check_fiado, settle_payments};
use time::OffsetDateTime;
use uuid::Uuid;

use super::charge_use::take_charges;
use super::error::{Sales, SalesError};
use super::sale_read::sale_view;
use super::sale_replay::{Asked, replay};
use super::views::Sale;
use super::{CreateProof, Outcome, SalesDeps, begin};
use crate::infra::sales::{self, SaleHeader};

pub(crate) struct NewSale<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub unit_codes: Vec<&'a str>,
    pub customer_id: Option<Uuid>,
    pub discount: Discount,
    pub payments: Vec<RawPayment<'a>>,
    pub note: Option<&'a str>,
    /// The day it was made; absent = today.
    pub sold_on: Option<&'a str>,
}

pub(crate) async fn create_sale(
    deps: &SalesDeps,
    proof: &CreateProof,
    input: NewSale<'_>,
) -> Sales<Outcome<Sale>> {
    let asked = Asked::parse(input)?;
    let sold_at = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    if let Some(existing) = sales::by_key(tx.conn(), asked.key).await? {
        return replay(tx, existing, &asked, sold_at).await;
    }
    let time = sale_time(&mut tx, asked.sold_on, sold_at).await?;
    let units = inventory::lock_units_for_sale(&mut tx, asked.store, &asked.codes, time).await?;
    if let Some(existing) = sales::by_key(tx.conn(), asked.key).await? {
        return replay(tx, existing, &asked, sold_at).await;
    }
    require_customer(&mut tx, asked.customer).await?;
    check_fiado(&asked.payments, asked.customer.is_some(), time.on)?;
    take_charges(&mut tx, asked.store, &asked.payments).await?;
    let totals = SaleTotals::compute(units.units().iter().map(|u| u.price), asked.discount)?;
    settle_payments(totals.total, &asked.payments)?;
    record(tx, proof, &asked, (units, totals, time)).await
}

/// Writes the sale, sells its units, writes lines and payments, commits.
async fn record(
    mut tx: TenantTx,
    proof: &CreateProof,
    asked: &Asked,
    (units, totals, time): (UnitsForSale, SaleTotals, SaleTime),
) -> Sales<Outcome<Sale>> {
    let tenant = proof.context().tenant_id();
    let header = SaleHeader {
        id: Uuid::now_v7(),
        store: asked.store,
        key: asked.key,
        customer: asked.customer,
        totals,
        note: asked.note.as_deref(),
        sold_at: time.at,
        sold_on: time.on,
    };
    if !sales::insert(tx.conn(), tenant, &header).await? {
        let existing = sales::by_key(tx.conn(), asked.key).await?;
        let existing = existing.ok_or(SalesError::KeyReused(asked.key))?;
        return replay(tx, existing, asked, time.at).await;
    }
    let sold = units.sell(&mut tx, header.id).await?;
    let place = (header.id, header.store);
    sales::insert_lines(tx.conn(), tenant, place, &sold).await?;
    sales::insert_payments(tx.conn(), tenant, place, &asked.payments).await?;
    let sale = sale_view(&mut tx, header.id, time.at).await?;
    tx.commit().await?;
    Ok(Outcome::Created(sale))
}

/// The sale's record instant with the day it was made: `date` as asked, in
/// range of the clock's day (422 otherwise; 0033's CHECK too).
pub(crate) async fn sale_time(
    tx: &mut TenantTx,
    date: BusinessDate,
    at: OffsetDateTime,
) -> Sales<SaleTime> {
    let today = inventory::local_date(tx.conn(), at).await?;
    Ok(SaleTime {
        at,
        on: date.recorded_on(today)?,
    })
}

pub(crate) async fn require_customer(tx: &mut TenantTx, customer: Option<Uuid>) -> Sales<()> {
    let Some(id) = customer else {
        return Ok(());
    };
    if !sales::customer_exists(tx.conn(), id).await? {
        return Err(SalesError::not_found("customer", id));
    }
    Ok(())
}
