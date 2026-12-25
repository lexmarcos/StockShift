//! Cost prices (what a unit cost the company) and what is derived from them
//! (a sale's profit) leave the server only for callers holding `costs.view`.
//!
//! [`CostCents`] has no `Serialize`, `Display` or getter: the only way into a
//! response is [`CostSight::show`], which yields a [`ShownCost`] (`null` for
//! everyone without the permission), and a `CostSight` is only made from the
//! caller's `AuthContext`. Ordering by a cost takes a [`SeenCosts`], which
//! only exists for a caller who sees them. A response field typed `i64` for a cost can't be
//! filled from a `CostCents`, and `bin/server/tests/cost_fields.rs` fails on
//! any cost or profit property of a response that isn't a `ShownCost`.

use serde::Serialize;
use utoipa::ToSchema;

use crate::auth::AuthContext;
use crate::auth::permission::Permission;

/// A cost in cents, or an amount computed from costs (profit, possibly
/// negative). Built from a database column; it stays hidden whatever is
/// computed from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct CostCents(i64);

impl CostCents {
    /// A value read from a cost column.
    ///
    /// ```
    /// use platform::auth::cost::CostCents;
    /// let cost = CostCents::from_cents(4_990);
    /// assert_eq!(cost.plus(cost), CostCents::from_cents(9_980));
    /// ```
    pub const fn from_cents(cents: i64) -> Self {
        Self(cents)
    }

    /// Saturating sum: costs are bounded by the CHECKs, overflow can't happen.
    pub const fn plus(self, other: Self) -> Self {
        Self(self.0.saturating_add(other.0))
    }

    /// A value derived from this cost stays as hidden as the cost.
    ///
    /// ```
    /// use platform::auth::cost::CostCents;
    /// let profit = CostCents::from_cents(4_990).derive(|cost| 15_990 - cost);
    /// assert_eq!(profit, CostCents::from_cents(11_000));
    /// ```
    pub fn derive(self, rule: impl FnOnce(i64) -> i64) -> Self {
        Self(rule(self.0))
    }
}

impl std::iter::Sum for CostCents {
    fn sum<I: Iterator<Item = Self>>(costs: I) -> Self {
        costs.fold(Self::default(), Self::plus)
    }
}

/// Read straight from a `bigint` cost column, so row structs never hold a
/// cost as a plain `i64`.
impl sqlx::Type<sqlx::Postgres> for CostCents {
    fn type_info() -> sqlx::postgres::PgTypeInfo {
        <i64 as sqlx::Type<sqlx::Postgres>>::type_info()
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Postgres> for CostCents {
    fn decode(value: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        Ok(Self(<i64 as sqlx::Decode<'r, sqlx::Postgres>>::decode(
            value,
        )?))
    }
}

/// Written back as it was read (a sale line snapshots its unit's cost), so
/// a cost never has to become an `i64` on its way between two columns.
impl sqlx::Encode<'_, sqlx::Postgres> for CostCents {
    fn encode_by_ref(
        &self,
        buf: &mut sqlx::postgres::PgArgumentBuffer,
    ) -> Result<sqlx::encode::IsNull, sqlx::error::BoxDynError> {
        <i64 as sqlx::Encode<'_, sqlx::Postgres>>::encode_by_ref(&self.0, buf)
    }
}

impl sqlx::postgres::PgHasArrayType for CostCents {
    fn array_type_info() -> sqlx::postgres::PgTypeInfo {
        <i64 as sqlx::postgres::PgHasArrayType>::array_type_info()
    }
}

/// Whether the caller sees costs, decided from their permissions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CostSight {
    visible: bool,
}

impl CostSight {
    /// ```ignore
    /// let sight = CostSight::of(proof.context());
    /// let field = sight.show(row.cost);
    /// ```
    pub fn of(context: &AuthContext) -> Self {
        Self {
            visible: context.has(Permission::CostsView),
        }
    }

    pub fn show(self, cost: CostCents) -> ShownCost {
        ShownCost(self.visible.then_some(cost.0))
    }

    /// Proof that the caller sees costs, to order by one; `None` for
    /// everyone else, to whom the order alone would tell them.
    pub fn seen(self) -> Option<SeenCosts> {
        self.visible.then_some(SeenCosts(()))
    }
}

/// Held only by a caller with `costs.view` ([`CostSight::seen`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeenCosts(());

impl SeenCosts {
    /// The cost as a number, to sort and page by.
    ///
    /// ```ignore
    /// let seen = CostSight::of(proof.context()).seen().ok_or(CostsHidden)?;
    /// rows.sort_by_key(|row| seen.cents(row.cost));
    /// ```
    pub const fn cents(self, cost: CostCents) -> i64 {
        cost.0
    }
}

/// Cents, only for callers holding `costs.view`; `null` for everyone else.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(transparent)]
#[schema(value_type = Option<i64>)]
pub struct ShownCost(Option<i64>);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hidden_cost_serializes_as_null_and_a_shown_one_as_cents() {
        let cost = CostCents::from_cents(4_990);
        let hidden = CostSight { visible: false }.show(cost);
        let shown = CostSight { visible: true }.show(cost);
        assert_eq!(serde_json::to_string(&hidden).ok(), Some("null".into()));
        assert_eq!(serde_json::to_string(&shown).ok(), Some("4990".into()));
    }

    #[test]
    fn only_a_caller_who_sees_costs_can_order_by_them() {
        let cost = CostCents::from_cents(4_990);
        assert!(CostSight { visible: false }.seen().is_none());
        let seen = CostSight { visible: true }.seen();
        assert_eq!(seen.map(|seen| seen.cents(cost)), Some(4_990));
    }

    #[test]
    fn costs_sum_and_derive_without_leaving_the_type() {
        let total: CostCents = [1, 2, 3].into_iter().map(CostCents::from_cents).sum();
        assert_eq!(total.derive(|c| 10 - c), CostCents::from_cents(4));
    }
}
