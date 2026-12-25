//! A customer pays towards their fiado. Rust records the payment in the
//! store the client names (one the caller accesses); the database settles
//! the customer's open installments of the stores the caller accesses,
//! oldest due date first, under the customer's lock, and refuses more than
//! they owe (SSPAY → 422 naming both). Idempotent by key: the same key
//! again returns the same receipt (200), never a second payment.
//!
//! A payment typed in late has the day it was received (`received_on`,
//! 0033) and settles only sales made until then.

use catalog::UserRef;
use inventory::StoreRef;
use platform::db::TenantTx;
use sales_domain::{BusinessDate, PaymentMethod, parse_note, parse_received};
use std::collections::HashMap;
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::fiado_views::{AllocationView, ReceivedPayment};
use super::sale_read::corrupt;
use super::views::PaymentMethodView;
use super::{CreateProof, Outcome, SalesDeps, begin};
use crate::infra::customer_payments::{self as payments, AllocationRow, PaymentHeader, PaymentRow};
use crate::infra::{fiado, sales};

pub(crate) struct NewCustomerPayment<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub method: &'a str,
    pub amount_cents: i64,
    pub card_installments: Option<i64>,
    pub note: Option<&'a str>,
    /// The day it was received; absent = today.
    pub received_on: Option<&'a str>,
}

pub(crate) async fn receive_payment(
    deps: &SalesDeps,
    proof: &CreateProof,
    customer: Uuid,
    input: NewCustomerPayment<'_>,
) -> Sales<Outcome<ReceivedPayment>> {
    let paid = parse_received(input.method, input.amount_cents, input.card_installments)?;
    let note = parse_note("note", input.note)?;
    let received_on = BusinessDate::parse("received_on", input.received_on)?;
    let mut tx = begin(deps, proof.context()).await?;
    let key = input.idempotency_key;
    if let Some(existing) = payments::by_key(tx.conn(), key).await? {
        return replay(tx, existing, (customer, key)).await;
    }
    let received_at = deps.clock.now();
    let today = fiado::local_date(tx.conn(), received_at).await?;
    let received_on = received_on.recorded_on(today)?;
    require_visible(&mut tx, customer, input.store_id).await?;
    let header = PaymentHeader {
        id: Uuid::now_v7(),
        store: input.store_id,
        customer,
        key,
        method: paid.method.as_str(),
        amount_cents: paid.amount.cents(),
        card_installments: paid.card_installments.map(|card| i16::from(card.count())),
        note: note.as_ref().map(|note| note.as_str()),
        received_at,
        received_on,
    };
    if !payments::insert(tx.conn(), proof.context().tenant_id(), &header).await? {
        let existing = payments::by_key(tx.conn(), key).await?;
        return replay(
            tx,
            existing.ok_or(SalesError::KeyReused(key))?,
            (customer, key),
        )
        .await;
    }
    let receipt = payment_view(&mut tx, header.id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(receipt))
}

/// The customer (company-wide) and the store (one the caller accesses)
/// must be visible: otherwise 404, like another company's id.
async fn require_visible(tx: &mut TenantTx, customer: Uuid, store: Uuid) -> Sales<()> {
    if !sales::customer_exists(tx.conn(), customer).await? {
        return Err(SalesError::not_found("customer", customer));
    }
    if !payments::store_visible(tx.conn(), store).await? {
        return Err(SalesError::not_found("store", store));
    }
    Ok(())
}

/// The key's payment, if it was this customer's; a key used for another
/// customer, or taken by a payment the caller can't see, is a 409.
async fn replay(
    mut tx: TenantTx,
    (id, paid_by): (Uuid, Uuid),
    (customer, key): (Uuid, Uuid),
) -> Sales<Outcome<ReceivedPayment>> {
    if paid_by != customer {
        return Err(SalesError::KeyReused(key));
    }
    let receipt = payment_view(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(receipt))
}

async fn payment_view(tx: &mut TenantTx, id: Uuid) -> Sales<ReceivedPayment> {
    let rows = payments::payments(tx.conn(), id, false).await?;
    payment_views(tx, rows)
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| SalesError::not_found("payment", id))
}

/// Payments with the allocations the caller can see, in the rows' order.
pub(crate) async fn payment_views(
    tx: &mut TenantTx,
    rows: Vec<PaymentRow>,
) -> Sales<Vec<ReceivedPayment>> {
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let mut by_payment: HashMap<Uuid, Vec<AllocationView>> = HashMap::new();
    for row in payments::allocations(tx.conn(), &ids).await? {
        let (payment, view) = allocation_view(row);
        by_payment.entry(payment).or_default().push(view);
    }
    rows.into_iter()
        .map(|row| {
            let allocations = by_payment.remove(&row.id).unwrap_or_default();
            received_view(row, allocations)
        })
        .collect()
}

fn allocation_view(row: AllocationRow) -> (Uuid, AllocationView) {
    let view = AllocationView {
        sale_id: row.sale_id,
        number: row.number,
        due_on: row.due_on,
        amount_cents: row.amount_cents,
    };
    (row.customer_payment_id, view)
}

fn received_view(row: PaymentRow, allocations: Vec<AllocationView>) -> Sales<ReceivedPayment> {
    let method =
        PaymentMethod::parse(&row.method).ok_or_else(|| corrupt("payment method", &row.method))?;
    Ok(ReceivedPayment {
        id: row.id,
        customer_id: row.customer_id,
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        method: PaymentMethodView::from(method),
        amount_cents: row.amount_cents,
        card_installments: row.card_installments,
        note: row.note,
        received_at: row.received_at,
        received_on: row.received_on,
        received_by: UserRef {
            id: row.created_by,
            display_name: row.receiver_name,
        },
        allocations,
    })
}
