//! Units written off in a period, by reason. Given away and used by the
//! company are apart from losses (`WriteOffReason::is_loss`).

use inventory_domain::WriteOffReason;
use kernel::DatePeriod;
use platform::auth::cost::{CostCents, CostSight};
use uuid::Uuid;

use super::error::Inventory;
use super::report_views::{LossesReport, ReasonTotal, WrittenOffUnits};
use super::{InventoryDeps, ReportProof, begin_report};
use crate::infra::report_reads::{self as reads, LossRow};

pub(crate) async fn losses(
    deps: &InventoryDeps,
    proof: &ReportProof,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Inventory<LossesReport> {
    let sight = CostSight::of(proof.context());
    let (mut tx, _) = begin_report(deps, proof, store).await?;
    let rows = reads::written_off(tx.conn(), period, store).await?;
    tx.commit().await?;
    let total_of = |counts: &dyn Fn(WriteOffReason) -> bool| {
        let counted = WriteOffReason::ALL.into_iter().filter(|r| counts(*r));
        total(counted, &rows, sight)
    };
    Ok(LossesReport {
        period: period.into(),
        lost: total_of(&WriteOffReason::is_loss),
        given_or_used: total_of(&|reason| !reason.is_loss()),
        reasons: WriteOffReason::ALL
            .into_iter()
            .map(|reason| ReasonTotal {
                reason: reason.into(),
                is_loss: reason.is_loss(),
                total: total_of(&|other| other == reason),
            })
            .collect(),
    })
}

/// The rows of `reasons`, added up; one without a row wrote off nothing.
fn total(
    reasons: impl Iterator<Item = WriteOffReason>,
    rows: &[LossRow],
    sight: CostSight,
) -> WrittenOffUnits {
    let (units, cost) = reasons
        .filter_map(|reason| rows.iter().find(|row| row.reason == reason.as_str()))
        .fold((0, CostCents::default()), |(units, cost), row| {
            (units + row.units, cost.plus(row.cost_cents))
        });
    WrittenOffUnits {
        units,
        cost_cents: sight.show(cost),
    }
}
