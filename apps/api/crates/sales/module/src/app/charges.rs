//! Card charges made in InfinitePay's app: created before that app opens,
//! then approved or declined by the seller, who saw its screen. An approved
//! charge pays one sale (`charge_use`), or is marked refunded once given
//! back in InfinitePay's app. Which change is allowed is the database's
//! rule (SSCHG, migration 0025).

use platform::cursor;
use platform::db::TenantTx;
use sales_domain::{ChargeStatus, ChargeTerms, PaymentMethod};
use uuid::Uuid;

use super::charge_views::{CardCharge, CardChargePage, ChargeCodes};
use super::error::{Sales, SalesError};
use super::sale_read::{corrupt, micros};
use super::{CreateProof, Outcome, PAGE_SIZE, SalesDeps, begin};
use crate::infra::card_charges::{self as charges, ChargeRow, NewChargeRow, UnusedFilter};
use crate::infra::customer_payments::store_visible;

pub(crate) struct NewCharge<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub method: &'a str,
    pub amount_cents: i64,
    pub installments: i64,
}

/// Idempotent by key: the same request again returns the same charge (and
/// the same order_ref), never a second one to charge.
pub(crate) async fn create_charge(
    deps: &SalesDeps,
    proof: &CreateProof,
    input: NewCharge<'_>,
) -> Sales<Outcome<CardCharge>> {
    let terms = ChargeTerms::parse(input.method, input.amount_cents, input.installments)?;
    let charge = NewChargeRow {
        id: Uuid::now_v7(),
        store: input.store_id,
        key: input.idempotency_key,
        order_ref: charges::fresh_order_ref()?,
        terms,
        created_at: deps.clock.now(),
    };
    let mut tx = begin(deps, proof.context()).await?;
    if let Some(existing) = charges::by_key(tx.conn(), charge.key).await? {
        return replay(existing, &charge);
    }
    if !store_visible(tx.conn(), charge.store).await? {
        return Err(SalesError::not_found("store", charge.store));
    }
    if !charges::insert(tx.conn(), proof.context().tenant_id(), &charge).await? {
        let existing = charges::by_key(tx.conn(), charge.key).await?;
        return replay(existing.ok_or(SalesError::KeyReused(charge.key))?, &charge);
    }
    let created = find(&mut tx, charge.id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(created))
}

/// The key's charge, if it is the one asked for: a key used for another
/// store, method, amount or installments is a 409, never that charge.
fn replay(existing: ChargeRow, asked: &NewChargeRow) -> Sales<Outcome<CardCharge>> {
    let terms = terms_of(&existing)?;
    if existing.store_id != asked.store || terms != asked.terms {
        return Err(SalesError::KeyReused(asked.key));
    }
    Ok(Outcome::Replayed(charge_view(existing)?))
}

pub(crate) async fn show_charge(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
) -> Sales<CardCharge> {
    let mut tx = begin(deps, proof.context()).await?;
    let charge = find(&mut tx, id).await?;
    tx.commit().await?;
    Ok(charge)
}

/// Approves, declines or marks refunded, as `to` says; the status it
/// already has changes nothing and returns it as it is.
pub(crate) async fn decide_charge(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
    to: ChargeStatus,
) -> Sales<CardCharge> {
    let mut tx = begin(deps, proof.context()).await?;
    if !charges::set_status(tx.conn(), id, to).await? {
        return Err(SalesError::not_found(CHARGE, id));
    }
    let charge = find(&mut tx, id).await?;
    tx.commit().await?;
    Ok(charge)
}

/// One page of a store's charges, open or approved, that paid no sale: an
/// open one may have gone through without an answer. A store the
/// caller can't access lists nothing.
pub(crate) async fn list_unused(
    deps: &SalesDeps,
    proof: &CreateProof,
    (store, after): (Uuid, Option<&str>),
) -> Sales<CardChargePage> {
    let filter = UnusedFilter {
        store,
        after: cursor::decode(after)?,
        limit: i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX),
    };
    let mut tx = begin(deps, proof.context()).await?;
    let rows = charges::unused(tx.conn(), &filter).await?;
    tx.commit().await?;
    let views = rows
        .into_iter()
        .map(charge_view)
        .collect::<Sales<Vec<_>>>()?;
    let (items, next_cursor) = cursor::page(views, PAGE_SIZE, |c: &CardCharge| {
        (micros(c.created_at), c.id)
    });
    Ok(CardChargePage { items, next_cursor })
}

/// What a 404 calls it.
pub(crate) const CHARGE: &str = "card charge";

async fn find(tx: &mut TenantTx, id: Uuid) -> Sales<CardCharge> {
    let row = charges::by_ids(tx.conn(), &[id]).await?.into_iter().next();
    charge_view(row.ok_or_else(|| SalesError::not_found(CHARGE, id))?)
}

/// A stored charge's terms: its CHECKs are at least as strict as `parse`.
pub(crate) fn terms_of(row: &ChargeRow) -> Sales<ChargeTerms> {
    Ok(ChargeTerms::parse(
        &row.method,
        row.amount_cents,
        i64::from(row.installments),
    )?)
}

pub(crate) fn status_of(row: &ChargeRow) -> Sales<ChargeStatus> {
    ChargeStatus::parse(&row.status).ok_or_else(|| corrupt("card charge status", &row.status))
}

fn charge_view(row: ChargeRow) -> Sales<CardCharge> {
    let status = status_of(&row)?;
    let method =
        PaymentMethod::parse(&row.method).ok_or_else(|| corrupt("charge method", &row.method))?;
    let codes = match (row.nsu, row.aut, row.returned_at) {
        (Some(nsu), Some(aut), Some(returned_at)) => Some(ChargeCodes {
            nsu,
            aut,
            card_brand: row.card_brand,
            returned_at,
        }),
        _ => None,
    };
    Ok(CardCharge {
        id: row.id,
        order_ref: row.order_ref,
        store_id: row.store_id,
        method: method.into(),
        amount_cents: row.amount_cents,
        installments: row.installments,
        status: status.into(),
        codes,
        created_at: row.created_at,
        sale_id: row.sale_id,
    })
}
