//! The last cost recorded for each variant, to prefill a new line of the
//! next entry ("Dar entrada") on any phone of the company. Derived from the
//! entries themselves (migration 0028), never stored apart; shown only to
//! `costs.view` holders, like every cost.

use std::collections::{HashMap, HashSet};

use platform::auth::cost::{CostCents, CostSight};
use uuid::Uuid;

use super::entries::StockProof;
use super::error::Inventory;
use super::views::LastCost;
use super::{InventoryDeps, begin};
use crate::infra::last_costs::{self, LastCostRow};

/// The newest recorded cost of each variant asked that has one, in the
/// order asked (repeats once); `unit_cost_cents` is null without
/// `costs.view`. Needs `stock.manage`: it is the entry's prefill, and it
/// reads entries of stores the caller may not access.
///
/// ```ignore
/// let costs = last_costs(&deps, &proof, &[kaiak]).await?; // [LastCost { variant_id: kaiak, .. }]
/// ```
pub(crate) async fn last_costs(
    deps: &InventoryDeps,
    proof: &StockProof,
    ids: &[Uuid],
) -> Inventory<Vec<LastCost>> {
    let mut tx = begin(deps, proof.context()).await?;
    let rows = last_costs::last_costs(tx.conn(), ids).await?;
    tx.commit().await?;
    let sight = CostSight::of(proof.context());
    Ok(in_request_order(ids, rows)
        .into_iter()
        .map(|(variant_id, cost)| LastCost {
            variant_id,
            unit_cost_cents: sight.show(cost),
        })
        .collect())
}

/// Variants with a recorded cost, once each, in the order asked.
fn in_request_order(ids: &[Uuid], rows: Vec<LastCostRow>) -> Vec<(Uuid, CostCents)> {
    let costs: HashMap<Uuid, CostCents> = rows
        .into_iter()
        .map(|row| (row.variant_id, row.unit_cost_cents))
        .collect();
    let mut answered = HashSet::new();
    ids.iter()
        .filter_map(|id| Some((*id, *costs.get(id)?)))
        .filter(|(id, _)| answered.insert(*id))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(variant_id: Uuid, cents: i64) -> LastCostRow {
        LastCostRow {
            variant_id,
            unit_cost_cents: CostCents::from_cents(cents),
        }
    }

    #[test]
    fn answers_variants_with_a_cost_once_in_the_order_asked() {
        let (a, b, never) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let answer = in_request_order(&[b, never, a, b], vec![row(a, 4_990), row(b, 0)]);
        assert_eq!(
            answer,
            [
                (b, CostCents::from_cents(0)),
                (a, CostCents::from_cents(4_990))
            ]
        );
    }
}
