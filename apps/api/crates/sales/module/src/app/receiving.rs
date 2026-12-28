//! A customer pays towards their fiado. Rust records the payment in the
//! store the client names (one the caller accesses); the database settles
//! the customer's old debts, then their open installments, of the stores the
//! caller accesses, oldest first, under the customer's lock, and refuses more than
//! they owe (SSPAY → 422 naming both). Idempotent by key and content: the
//! same request again returns the same receipt (200), never a second
//! payment; another request with the key is a 409 naming the payment it
//! made, never a receipt of money nobody recorded
//! (`bin/server/tests/fiado_replays.rs`).
//!
//! A payment typed in late has the day it was received (`received_on`,
//! 0033) and settles only sales made, and old debts of, until then.

use catalog::UserRef;
use inventory::StoreRef;
use platform::db::TenantTx;
use sales_domain::{BusinessDate, Payment, PaymentMethod, parse_note, parse_received};
use std::collections::HashMap;
use time::Date;
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::fiado_views::{AllocationView, ReceivedPayment};
use super::old_debt_views::OldDebtAllocationView;
use super::sale_read::corrupt;
use super::views::PaymentMethodView;
use super::{CreateProof, Outcome, SalesDeps, begin};
use crate::infra::customer_payments::{self as payments, AllocationRow, PaymentHeader, PaymentRow};
use crate::infra::sale_requests::PaymentColumns;
use crate::infra::{old_debts, sales};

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

/// `NewCustomerPayment` once its text parsed. Taken apart without `..` here
/// and in `made`: a new field is compared or it doesn't compile.
struct Asked {
    customer: Uuid,
    store: Uuid,
    key: Uuid,
    paid: Payment,
    note: Option<String>,
    received_on: BusinessDate,
}

impl Asked {
    fn parse(customer: Uuid, input: NewCustomerPayment<'_>) -> Sales<Self> {
        let NewCustomerPayment {
            store_id,
            idempotency_key,
            method,
            amount_cents,
            card_installments,
            note,
            received_on,
        } = input;
        Ok(Self {
            customer,
            store: store_id,
            key: idempotency_key,
            paid: parse_received(method, amount_cents, card_installments)?,
            note: parse_note("note", note)?.map(|note| note.as_str().to_owned()),
            received_on: BusinessDate::parse("received_on", received_on)?,
        })
    }

    /// Whether this request made `row`, recorded on `recorded_on`; what it
    /// settled is the database's. The day may be said now and not then, like
    /// a sale's. A credit card row from before 0032 has no installments, and
    /// is never taken for a request, which says them.
    fn made(&self, row: &PaymentRow, recorded_on: Date) -> bool {
        let Self {
            customer,
            store,
            key: _,
            paid,
            note,
            received_on,
        } = self;
        let asked = PaymentColumns::of(paid);
        let recorded = PaymentColumns {
            method: row.method.clone(),
            amount_cents: row.amount_cents,
            installment_count: None,
            first_due_on: None,
            charge_id: None,
            card_installments: row.card_installments,
        };
        row.customer_id == *customer
            && row.store_id == *store
            && asked == recorded
            && row.note == *note
            && received_on.recorded_on(recorded_on) == Ok(row.received_on)
    }
}

pub(crate) async fn receive_payment(
    deps: &SalesDeps,
    proof: &CreateProof,
    customer: Uuid,
    input: NewCustomerPayment<'_>,
) -> Sales<Outcome<ReceivedPayment>> {
    let asked = Asked::parse(customer, input)?;
    let mut tx = begin(deps, proof.context()).await?;
    if let Some(existing) = payments::by_key(tx.conn(), asked.key).await? {
        return replay(tx, existing, &asked).await;
    }
    let received_at = deps.clock.now();
    let today = inventory::local_date(tx.conn(), received_at).await?;
    let received_on = asked.received_on.recorded_on(today)?;
    require_visible(&mut tx, customer, asked.store).await?;
    let paid = PaymentColumns::of(&asked.paid);
    let header = PaymentHeader {
        id: Uuid::now_v7(),
        store: asked.store,
        customer,
        key: asked.key,
        method: &paid.method,
        amount_cents: paid.amount_cents,
        card_installments: paid.card_installments,
        note: asked.note.as_deref(),
        received_at,
        received_on,
    };
    if !payments::insert(tx.conn(), proof.context().tenant_id(), &header).await? {
        // Taken while this one waited, or by a payment the caller can't see.
        let existing = payments::by_key(tx.conn(), asked.key).await?;
        let existing = existing.ok_or(SalesError::KeyReused(asked.key))?;
        return replay(tx, existing, &asked).await;
    }
    let receipt = payment_view(&mut tx, header.id).await?;
    tx.commit().await?;
    Ok(Outcome::Created(receipt))
}

/// The customer (company-wide) and the store (one the caller accesses)
/// must be visible: otherwise 404, like another company's id.
pub(crate) async fn require_visible(tx: &mut TenantTx, customer: Uuid, store: Uuid) -> Sales<()> {
    if !sales::customer_exists(tx.conn(), customer).await? {
        return Err(SalesError::not_found("customer", customer));
    }
    if !payments::store_visible(tx.conn(), store).await? {
        return Err(SalesError::not_found("store", store));
    }
    Ok(())
}

/// The key's payment `id`, if `asked` is the request that made it; otherwise
/// a 409 naming it.
async fn replay(mut tx: TenantTx, id: Uuid, asked: &Asked) -> Sales<Outcome<ReceivedPayment>> {
    let rows = payments::payments(tx.conn(), id, false).await?;
    let recorded = rows
        .first()
        .ok_or_else(|| SalesError::not_found("payment", id))?;
    let recorded_on = inventory::local_date(tx.conn(), recorded.received_at).await?;
    if !asked.made(recorded, recorded_on) {
        return Err(SalesError::KeyMade {
            key: asked.key,
            made: "payment",
            id,
        });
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
    let mut of_old_debts = old_debt_allocations(tx, &ids).await?;
    rows.into_iter()
        .map(|row| {
            let allocations = by_payment.remove(&row.id).unwrap_or_default();
            let old_debts = of_old_debts.remove(&row.id).unwrap_or_default();
            received_view(row, allocations, old_debts)
        })
        .collect()
}

/// What each payment settled of old debts.
async fn old_debt_allocations(
    tx: &mut TenantTx,
    payments: &[Uuid],
) -> Sales<HashMap<Uuid, Vec<OldDebtAllocationView>>> {
    let mut by_payment: HashMap<Uuid, Vec<OldDebtAllocationView>> = HashMap::new();
    for row in old_debts::allocations(tx.conn(), payments).await? {
        by_payment
            .entry(row.customer_payment_id)
            .or_default()
            .push(OldDebtAllocationView {
                old_debt_id: row.old_debt_id,
                as_of: row.as_of,
                amount_cents: row.amount_cents,
            });
    }
    Ok(by_payment)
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

fn received_view(
    row: PaymentRow,
    allocations: Vec<AllocationView>,
    old_debt_allocations: Vec<OldDebtAllocationView>,
) -> Sales<ReceivedPayment> {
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
        old_debt_allocations,
    })
}
