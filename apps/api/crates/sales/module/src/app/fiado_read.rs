//! Where a debt (an installment or an old debt) stands on the API clock's
//! date (America/Fortaleza), and the fiado part of a sale: its installments,
//! what was paid of each and their state.

use platform::db::TenantTx;
use sales_domain::days_late;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use super::error::Sales;
use super::fiado_views::{FiadoSummary, FiadoView, InstallmentState, InstallmentView};
use crate::infra::fiado::{self, InstallmentRow};
use crate::infra::old_debts::OldDebtRow;
use crate::infra::sale_reads::HeaderRow;

/// What decides where a debt stands. Without a due date it is never late.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Standing {
    amount_cents: i64,
    paid_cents: i64,
    due_on: Option<Date>,
    voided: bool,
}

impl Standing {
    pub(crate) fn state(self, today: Date) -> InstallmentState {
        if self.voided {
            InstallmentState::Voided
        } else if self.paid_cents >= self.amount_cents {
            InstallmentState::Paid
        } else if self.due_on.is_some_and(|due_on| due_on < today) {
            InstallmentState::Late
        } else {
            InstallmentState::Open
        }
    }

    /// What is still owed on it: nothing once paid in full or void.
    pub(crate) fn owed(self) -> i64 {
        if self.voided {
            return 0;
        }
        (self.amount_cents - self.paid_cents).max(0)
    }

    /// Days past due while late; 0 otherwise.
    pub(crate) fn days_late(self, today: Date) -> i64 {
        match (self.state(today), self.due_on) {
            (InstallmentState::Late, Some(due_on)) => days_late(due_on, today),
            _ => 0,
        }
    }
}

impl InstallmentRow {
    pub(crate) fn standing(&self) -> Standing {
        Standing {
            amount_cents: self.amount_cents,
            paid_cents: self.paid_cents,
            due_on: Some(self.due_on),
            voided: self.voided,
        }
    }
}

impl OldDebtRow {
    pub(crate) fn standing(&self) -> Standing {
        Standing {
            amount_cents: self.amount_cents,
            paid_cents: self.paid_cents,
            due_on: self.due_on,
            voided: self.voided_at.is_some(),
        }
    }
}

pub(crate) fn installment_view(row: &InstallmentRow, today: Date) -> InstallmentView {
    let standing = row.standing();
    InstallmentView {
        number: row.number,
        due_on: row.due_on,
        amount_cents: row.amount_cents,
        paid_cents: row.paid_cents,
        state: standing.state(today),
        days_late: standing.days_late(today),
    }
}

/// The sale's fiado with its installments, if it has a fiado row.
pub(crate) async fn sale_fiado(
    tx: &mut TenantTx,
    (sale, amount): (Uuid, Option<i64>),
    at: OffsetDateTime,
) -> Sales<Option<FiadoView>> {
    let Some(amount_cents) = amount else {
        return Ok(None);
    };
    let rows = fiado::of_sale(tx.conn(), sale).await?;
    let today = inventory::local_date(tx.conn(), at).await?;
    Ok(Some(FiadoView {
        amount_cents,
        paid_cents: rows.iter().map(|row| row.paid_cents).sum(),
        open_cents: rows.iter().map(|row| row.standing().owed()).sum(),
        installments: rows
            .iter()
            .map(|row| installment_view(row, today))
            .collect(),
    }))
}

/// The fiado of a sale in a listing.
pub(crate) fn fiado_summary(row: &HeaderRow) -> Option<FiadoSummary> {
    Some(FiadoSummary {
        amount_cents: row.fiado_cents?,
        paid_cents: row.fiado_paid_cents,
        installment_count: row.fiado_installments?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::Month;

    #[test]
    fn a_debt_without_a_deadline_is_never_late() {
        let day = |day| Date::from_calendar_date(2027, Month::March, day).unwrap_or(Date::MIN);
        let owing = Standing {
            amount_cents: 500,
            paid_cents: 200,
            due_on: None,
            voided: false,
        };
        assert_eq!(owing.state(day(10)), InstallmentState::Open);
        assert_eq!((owing.owed(), owing.days_late(day(10))), (300, 0));
        let due = Standing {
            due_on: Some(day(7)),
            ..owing
        };
        assert_eq!(due.state(day(7)), InstallmentState::Open, "due today");
        assert_eq!(due.state(day(10)), InstallmentState::Late);
        assert_eq!(due.days_late(day(10)), 3);
        let paid = Standing {
            paid_cents: 500,
            ..due
        };
        assert_eq!(paid.state(day(10)), InstallmentState::Paid);
        assert_eq!((paid.owed(), paid.days_late(day(10))), (0, 0));
        let voided = Standing {
            voided: true,
            ..due
        };
        assert_eq!(voided.state(day(10)), InstallmentState::Voided);
        assert_eq!((voided.owed(), voided.days_late(day(10))), (0, 0));
    }
}
