//! What customers owe, late first. The totals are the sums of the customers
//! listed (every page), read by the query behind `/receivables/late`, so the
//! three always agree.

use platform::cursor;
use sales_domain::days_late;
use time::Date;
use uuid::Uuid;

use super::customer_views::CustomerRef;
use super::error::Sales;
use super::report_views::{FiadoCustomer, FiadoReport};
use super::{PAGE_SIZE, ReportProof, SalesDeps, begin_report};
use crate::infra::fiado::{self, OwingRow};

/// Late before not late, then the oldest late date or the next one (none at
/// all comes last), then id.
type OwingKey = (bool, Option<Date>, Uuid);

pub(crate) async fn fiado_report(
    deps: &SalesDeps,
    proof: &ReportProof,
    store: Option<Uuid>,
    raw_cursor: Option<&str>,
) -> Sales<FiadoReport> {
    let after: Option<OwingKey> = cursor::decode(raw_cursor)?;
    let (mut tx, today) = begin_report(deps, proof, store).await?;
    let rows = fiado::owing(tx.conn(), today, store).await?;
    tx.commit().await?;
    let sum = |part: fn(&OwingRow) -> i64| rows.iter().map(part).sum();
    let (balance_cents, late_cents, due_soon_cents) = (
        sum(|row| row.balance_cents),
        sum(|row| row.late_cents),
        sum(|row| row.due_soon_cents),
    );
    let keyed = rows
        .into_iter()
        .map(|row| (owing_key(&row), customer(row, today)))
        .collect();
    let (items, next_cursor) = cursor::page_sorted(keyed, after.as_ref(), PAGE_SIZE);
    Ok(FiadoReport {
        balance_cents,
        late_cents,
        due_soon: fiado::due_soon(today).into(),
        due_soon_cents,
        items,
        next_cursor,
    })
}

fn owing_key(row: &OwingRow) -> OwingKey {
    // Only an old debt without a deadline has neither: after every date.
    let due = row.oldest_due_on.or(row.next_due_on).or(Some(Date::MAX));
    (row.oldest_due_on.is_none(), due, row.customer_id)
}

fn customer(row: OwingRow, today: Date) -> FiadoCustomer {
    FiadoCustomer {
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
        days_late: row.oldest_due_on.map_or(0, |due| days_late(due, today)),
        next_due_on: row.next_due_on,
    }
}
