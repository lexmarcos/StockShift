//! An old debt's request, and whether a repeated idempotency key is that
//! request again: a key used for another card (or another customer) is a 409
//! naming the debt it made, never that debt as if it were this one.
//!
//! The recorded card is read back through `OldDebt::parse`, so the two are
//! compared as whole values: a new field of a card is part of it, or it
//! doesn't compile here.

use platform::db::TenantTx;
use sales_domain::{OldDebt, RawOldDebt, RawOldDebtLine};
use time::OffsetDateTime;
use uuid::Uuid;

use kernel::calendar_date;

use super::Outcome;
use super::error::{Sales, SalesError};
use super::old_debt_views::OldDebtView;
use super::old_debts::{NewOldDebt, old_debt_view};
use crate::infra::old_debts::{self, OldDebtLineRow, OldDebtRow};

/// `NewOldDebt` once its text parsed, and whose it is.
pub(super) struct AskedOldDebt {
    pub customer: Uuid,
    pub store: Uuid,
    pub key: Uuid,
    pub card: OldDebt,
}

impl AskedOldDebt {
    pub fn parse(customer: Uuid, input: NewOldDebt<'_>) -> Sales<Self> {
        let NewOldDebt {
            store_id,
            idempotency_key,
            card,
        } = input;
        Ok(Self {
            customer,
            store: store_id,
            key: idempotency_key,
            card: OldDebt::parse(&card)?,
        })
    }

    /// Whether this request made the debt stored as `row` and `lines`; its
    /// payments and its void don't matter.
    fn made(&self, row: &OldDebtRow, lines: &[OldDebtLineRow]) -> bool {
        let Self {
            customer,
            store,
            key: _,
            card,
        } = self;
        row.customer_id == *customer
            && row.store_id == *store
            && recorded_card(row, lines).as_ref() == Some(card)
    }
}

/// The card as recorded; `None` if today's rules refuse it (then no request
/// that parsed is the same).
fn recorded_card(row: &OldDebtRow, lines: &[OldDebtLineRow]) -> Option<OldDebt> {
    let days: Vec<Option<String>> = lines
        .iter()
        .map(|line| line.happened_on.map(calendar_date::format))
        .collect();
    let lines = lines
        .iter()
        .zip(&days)
        .map(|(line, day)| RawOldDebtLine {
            kind: &line.kind,
            amount_cents: line.amount_cents,
            happened_on: day.as_deref(),
            description: line.description.as_deref(),
        })
        .collect();
    let due_on = row.due_on.map(calendar_date::format);
    OldDebt::parse(&RawOldDebt {
        opening_cents: row.opening_cents,
        amount_cents: row.amount_cents,
        as_of: &calendar_date::format(row.as_of),
        due_on: due_on.as_deref(),
        note: row.note.as_deref(),
        lines,
    })
    .ok()
}

/// The key's old debt `id` as it is now, if `asked` is the request that made
/// it; otherwise a 409 naming it.
pub(super) async fn replay(
    mut tx: TenantTx,
    id: Uuid,
    asked: &AskedOldDebt,
    at: OffsetDateTime,
) -> Sales<Outcome<OldDebtView>> {
    let rows = old_debts::old_debts(tx.conn(), id, false).await?;
    let lines = old_debts::lines(tx.conn(), &[id]).await?;
    if !rows.iter().any(|row| asked.made(row, &lines)) {
        return Err(SalesError::KeyMade {
            key: asked.key,
            made: "old debt",
            id,
        });
    }
    let debt = old_debt_view(&mut tx, id, at).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(debt))
}
