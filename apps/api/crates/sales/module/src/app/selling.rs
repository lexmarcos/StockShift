//! Making a sale: units in stock in one store, priced by the server (the
//! store's effective price now), discount on the total, payments summing to
//! it. Idempotent by key: the same key again returns the sale it made (200).
//!
//! Order: the units are locked first (in code order, by inventory), so a
//! repeat of a request still in flight waits for it on the same units and
//! then finds its sale by key; then the totals, the sale row (ON CONFLICT
//! DO NOTHING on the key), the sell change (the unit guard refuses what
//! can't be sold, inventory names the unit), the lines and the payments.
//! The database checks it all adds up at commit.

use inventory::UnitsForSale;
use inventory_domain::parse_unit_codes;
use platform::db::TenantTx;
use sales_domain::{
    Discount, Payment, RawPayment, SaleTotals, parse_note, parse_payments, settle_payments,
};
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::sale_read::sale_view;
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
        return replay(tx, existing).await;
    }
    let units = inventory::lock_units_for_sale(&mut tx, input.store_id, &codes, sold_at).await?;
    if let Some(existing) = sales::by_key(tx.conn(), input.idempotency_key).await? {
        return replay(tx, existing).await;
    }
    require_customer(&mut tx, input.customer_id).await?;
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
        return replay(tx, existing.ok_or(SalesError::KeyReused(header.key))?).await;
    }
    let sold = units.sell(&mut tx, header.id).await?;
    let place = (header.id, header.store);
    sales::insert_lines(tx.conn(), tenant, place, &sold).await?;
    sales::insert_money_rows(tx.conn(), tenant, place, payments, false).await?;
    let sale = sale_view(&mut tx, header.id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(sale))
}

/// The key's sale, found by key under RLS: a key taken by a sale the caller
/// can't see (another store) is a 409 (`KeyReused`), never that sale.
async fn replay(mut tx: TenantTx, id: Uuid) -> Sales<Outcome<Sale>> {
    let sale = sale_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(sale))
}

async fn require_customer(tx: &mut TenantTx, customer: Option<Uuid>) -> Sales<()> {
    let Some(id) = customer else {
        return Ok(());
    };
    if !sales::customer_exists(tx.conn(), id).await? {
        return Err(SalesError::not_found("customer", id));
    }
    Ok(())
}
