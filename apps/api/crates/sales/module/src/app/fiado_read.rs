//! The fiado part of a sale: its installments, what was paid of each and
//! their state on the API clock's date (America/Fortaleza).

use platform::db::TenantTx;
use sales_domain::days_late;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use super::error::Sales;
use super::fiado_views::{FiadoSummary, FiadoView, InstallmentState, InstallmentView};
use crate::infra::fiado::{self, InstallmentRow};
use crate::infra::sale_reads::HeaderRow;

/// Where an installment stands on `today`.
pub(crate) fn state_of(row: &InstallmentRow, today: Date) -> InstallmentState {
    if row.voided {
        InstallmentState::Voided
    } else if row.paid_cents >= row.amount_cents {
        InstallmentState::Paid
    } else if row.due_on < today {
        InstallmentState::Late
    } else {
        InstallmentState::Open
    }
}

/// What is still owed on it: nothing once paid in full or void.
pub(crate) fn owed_on(row: &InstallmentRow) -> i64 {
    if row.voided {
        return 0;
    }
    (row.amount_cents - row.paid_cents).max(0)
}

pub(crate) fn installment_view(row: &InstallmentRow, today: Date) -> InstallmentView {
    let state = state_of(row, today);
    let late = match state {
        InstallmentState::Late => days_late(row.due_on, today),
        _ => 0,
    };
    InstallmentView {
        number: row.number,
        due_on: row.due_on,
        amount_cents: row.amount_cents,
        paid_cents: row.paid_cents,
        state,
        days_late: late,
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
        open_cents: rows.iter().map(owed_on).sum(),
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
