//! Making a sale: units in stock in one store, priced by the server (the
//! store's effective price now), discount on the total, payments summing to
//! it, at most one of them fiado (its installments are written by the
//! database from its terms). Idempotent by key: the same key again returns
//! the sale it made (200).
//!
//! Order: the units are locked first (in code order, by inventory), so a
//! repeat of a request still in flight waits for it on the same units and
//! then finds its sale by key; then the card charges it is paid with are
//! locked and checked (`charge_use`), the totals, the sale row (ON CONFLICT
//! DO NOTHING on the key), the sell change (the unit guard refuses what
//! can't be sold, inventory names the unit), the lines and the payments.
//! The database checks it all adds up at commit.

use inventory::UnitsForSale;
use inventory_domain::parse_unit_codes;
use platform::db::TenantTx;
use sales_domain::{
    Discount, Payment, RawPayment, SaleTotals, check_fiado, fiado_of, parse_note, parse_payments,
    settle_payments,
};
use time::OffsetDateTime;
use uuid::Uuid;

use super::charge_use::take_charges;
use super::error::{Sales, SalesError};
use super::sale_read::sale_view;
use super::views::Sale;
use super::{CreateProof, Outcome, SalesDeps, begin};
use crate::infra::fiado;
use crate::infra::sales::{self, SaleHeader};

pub(crate) struct NewSale<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub unit_codes: Vec<&'a str>,
    pub customer_id: Option<Uuid>,
    pub discount: Discount,
    pub payments: Vec<RawPayment<'a>>,
    pub note: Option<&'a str>,
}

/// The parts of the request that don't need the database.
struct Checked {
    payments: Vec<Payment>,
    note: Option<String>,
}

pub(crate) async fn create_sale(
    deps: &SalesDeps,
    proof: &CreateProof,
    input: NewSale<'_>,
) -> Sales<Outcome<Sale>> {
    let codes = parse_unit_codes(&input.unit_codes)?;
    let checked = Checked {
        payments: parse_payments(&input.payments)?,
        note: parse_note("note", input.note)?.map(|note| note.as_str().to_owned()),
    };
    let sold_at = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    if let Some(existing) = sales::by_key(tx.conn(), input.idempotency_key).await? {
        return replay(tx, existing, sold_at).await;
    }
    let units = inventory::lock_units_for_sale(&mut tx, input.store_id, &codes, sold_at).await?;
    if let Some(existing) = sales::by_key(tx.conn(), input.idempotency_key).await? {
        return replay(tx, existing, sold_at).await;
    }
    require_customer(&mut tx, input.customer_id).await?;
    check_fiado_terms(&mut tx, &checked.payments, input.customer_id, sold_at).await?;
    take_charges(&mut tx, input.store_id, &checked.payments).await?;
    let totals = SaleTotals::compute(units.units().iter().map(|u| u.price), input.discount)?;
    settle_payments(totals.total, &checked.payments)?;
    let header = SaleHeader {
        id: Uuid::now_v7(),
        store: input.store_id,
        key: input.idempotency_key,
        customer: input.customer_id,
        totals,
        note: checked.note.as_deref(),
        sold_at,
    };
    record(tx, proof, &header, units, &checked.payments).await
}

/// Writes the sale, sells its units, writes lines and payments, commits.
async fn record(
    mut tx: TenantTx,
    proof: &CreateProof,
    header: &SaleHeader<'_>,
    units: UnitsForSale,
    payments: &[Payment],
) -> Sales<Outcome<Sale>> {
    let tenant = proof.context().tenant_id();
    if !sales::insert(tx.conn(), tenant, header).await? {
        let existing = sales::by_key(tx.conn(), header.key).await?;
        let existing = existing.ok_or(SalesError::KeyReused(header.key))?;
        return replay(tx, existing, header.sold_at).await;
    }
    let sold = units.sell(&mut tx, header.id).await?;
    let place = (header.id, header.store);
    sales::insert_lines(tx.conn(), tenant, place, &sold).await?;
    sales::insert_payments(tx.conn(), tenant, place, payments).await?;
    let sale = sale_view(&mut tx, header.id, header.sold_at).await?;
    tx.commit().await?;
    Ok(Outcome::Created(sale))
}

/// The key's sale, found by key under RLS: a key taken by a sale the caller
/// can't see (another store) is a 409 (`KeyReused`), never that sale.
async fn replay(mut tx: TenantTx, id: Uuid, at: OffsetDateTime) -> Sales<Outcome<Sale>> {
    let sale = sale_view(&mut tx, id, at).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(sale))
}

/// A fiado payment needs a customer and a first due date from the sale's
/// date to a year later (the database checks both again, SSFIA).
async fn check_fiado_terms(
    tx: &mut TenantTx,
    payments: &[Payment],
    customer: Option<Uuid>,
    sold_at: OffsetDateTime,
) -> Sales<()> {
    if fiado_of(payments).is_none() {
        return Ok(());
    }
    let today = fiado::local_date(tx.conn(), sold_at).await?;
    Ok(check_fiado(payments, customer.is_some(), today)?)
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
