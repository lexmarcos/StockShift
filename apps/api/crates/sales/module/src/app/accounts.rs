//! Reading fiado: a customer's account (balance, old debts and installments
//! with their state, payments with what they settled) and the customers with
//! something past due. Limited to the caller's stores by the store
//! policy; "today" and "late" are judged on the API clock's date in
//! America/Fortaleza.

use inventory::StoreRef;
use platform::cursor;
use sales_domain::days_late;
use time::Date;
use uuid::Uuid;

use super::customer_views::CustomerRef;
use super::customers::load_customer;
use super::error::Sales;
use super::fiado_read::{Standing, installment_view};
use super::fiado_views::{
    AccountInstallment, CustomerAccount, InstallmentState, LateCustomer, LatePage,
};
use super::old_debts::old_debt_views;
use super::receiving::payment_views;
use super::{PAGE_SIZE, ReadProof, SalesDeps, begin};
use crate::infra::customer_payments as payments;
use crate::infra::fiado::{self, InstallmentRow, LateFilter, LateRow};
use crate::infra::old_debts::{self, OldDebtRow};

pub(crate) async fn show_account(
    deps: &SalesDeps,
    proof: &ReadProof,
    customer: Uuid,
) -> Sales<CustomerAccount> {
    let mut tx = begin(deps, proof.context()).await?;
    let found = load_customer(&mut tx, customer).await?;
    let today = inventory::local_date(tx.conn(), deps.clock.now()).await?;
    let rows = fiado::of_customer(tx.conn(), customer).await?;
    let debts = old_debts::old_debts(tx.conn(), customer, true).await?;
    let standings: Vec<Standing> = debts
        .iter()
        .map(OldDebtRow::standing)
        .chain(rows.iter().map(InstallmentRow::standing))
        .collect();
    let old_debts = old_debt_views(&mut tx, debts, today).await?;
    let received = payments::payments(tx.conn(), customer, true).await?;
    let received = payment_views(&mut tx, received).await?;
    tx.commit().await?;
    Ok(CustomerAccount {
        customer: found,
        balance_cents: standings.iter().map(|debt| debt.owed()).sum(),
        late_cents: late_cents(&standings, today),
        old_debts,
        installments: rows.iter().map(|row| account_line(row, today)).collect(),
        payments: received,
    })
}

fn account_line(row: &InstallmentRow, today: Date) -> AccountInstallment {
    AccountInstallment {
        sale_id: row.sale_id,
        store: StoreRef {
            id: row.store_id,
            name: row.store_name.clone(),
        },
        sold_at: row.sold_at,
        sold_on: row.sold_on,
        installment_count: row.installment_count,
        installment: installment_view(row, today),
    }
}

/// What is owed on the debts that are late.
fn late_cents(debts: &[Standing], today: Date) -> i64 {
    debts
        .iter()
        .filter(|debt| debt.state(today) == InstallmentState::Late)
        .map(|debt| debt.owed())
        .sum()
}

/// One page of customers with something past due, longest overdue first.
pub(crate) async fn list_late(
    deps: &SalesDeps,
    proof: &ReadProof,
    raw_cursor: Option<&str>,
) -> Sales<LatePage> {
    let after = cursor::decode(raw_cursor)?;
    let mut tx = begin(deps, proof.context()).await?;
    let today = inventory::local_date(tx.conn(), deps.clock.now()).await?;
    let filter = LateFilter {
        today,
        after,
        limit: i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX),
    };
    let rows = fiado::late(tx.conn(), &filter).await?;
    tx.commit().await?;
    let items: Vec<LateCustomer> = rows.into_iter().map(|row| late_view(row, today)).collect();
    let (items, next_cursor) = cursor::page(items, PAGE_SIZE, |late: &LateCustomer| {
        (late.oldest_due_on, late.customer.id)
    });
    Ok(LatePage { items, next_cursor })
}

fn late_view(row: LateRow, today: Date) -> LateCustomer {
    LateCustomer {
        customer: CustomerRef {
            id: row.customer_id,
            name: row.name,
        },
        phone: row.phone,
        balance_cents: row.balance_cents,
        late_cents: row.late_cents,
        late_installments: row.late_installments,
        late_old_debts: row.late_old_debts,
        oldest_due_on: row.oldest_due_on,
        days_late: days_late(row.oldest_due_on, today),
    }
}
