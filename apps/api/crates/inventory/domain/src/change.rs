//! The named changes a unit can go through. Mirrors the unit guard
//! (`inventory_unit_change` and `inventory_assert_unit_change`, migrations
//! 0016–0017): a test makes every change from every status in the database
//! and requires the same answer as `UnitStatus::apply`, and the movement kind
//! the trigger records to be `movement_kind`. The database is the guard;
//! Rust uses this to explain a refusal and to name what a write path does.

use crate::status::{UnitStatus, UnitUnavailable};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UnitChange {
    Sell,
    /// A write-off document (people's, or a count's missing units).
    WriteOff,
    /// Into an open transfer from the unit's store.
    Send,
    /// At the destination, while the transfer is open.
    Receive,
    /// Back at the origin: the transfer was completed with `return`.
    ReturnToOrigin,
    /// Written off at the origin: the transfer was completed with `lost`.
    LoseInTransit,
    /// A sold unit back in stock, same store.
    ReturnSale,
    /// Into the store of a closed count that scanned it (`bring_here`).
    MoveByCount,
}

impl UnitChange {
    pub const ALL: [UnitChange; 8] = [
        Self::Sell,
        Self::WriteOff,
        Self::Send,
        Self::Receive,
        Self::ReturnToOrigin,
        Self::LoseInTransit,
        Self::ReturnSale,
        Self::MoveByCount,
    ];

    /// `(from, to)`: the only status a change starts from, and where it ends.
    ///
    /// ```
    /// use inventory_domain::{UnitChange, UnitStatus};
    /// assert_eq!(UnitChange::Send.edge(), (UnitStatus::InStock, UnitStatus::InTransit));
    /// ```
    pub const fn edge(self) -> (UnitStatus, UnitStatus) {
        use UnitStatus::{InStock, InTransit, Sold, WrittenOff};
        match self {
            Self::Sell => (InStock, Sold),
            Self::WriteOff => (InStock, WrittenOff),
            Self::Send => (InStock, InTransit),
            Self::Receive | Self::ReturnToOrigin => (InTransit, InStock),
            Self::LoseInTransit => (InTransit, WrittenOff),
            Self::ReturnSale => (Sold, InStock),
            Self::MoveByCount => (InStock, InStock),
        }
    }

    /// The `unit_movements.kind` the change is recorded as.
    ///
    /// ```
    /// use inventory_domain::UnitChange;
    /// assert_eq!(UnitChange::ReturnToOrigin.movement_kind(), "transfer_returned");
    /// ```
    pub const fn movement_kind(self) -> &'static str {
        match self {
            Self::Sell => "sold",
            Self::WriteOff | Self::LoseInTransit => "written_off",
            Self::Send => "transferred_out",
            Self::Receive => "transferred_in",
            Self::ReturnToOrigin => "transfer_returned",
            Self::ReturnSale => "returned",
            Self::MoveByCount => "count_adjusted",
        }
    }
}

impl UnitStatus {
    /// The status after `change`, if a unit in this status can make it.
    ///
    /// ```
    /// use inventory_domain::{UnitChange, UnitStatus};
    /// assert_eq!(UnitStatus::InStock.apply(UnitChange::Send), Ok(UnitStatus::InTransit));
    /// let refused = UnitStatus::Sold.apply(UnitChange::Send).unwrap_err();
    /// assert_eq!(refused.to_string(), "already sold");
    /// ```
    pub fn apply(self, change: UnitChange) -> Result<UnitStatus, UnitUnavailable> {
        let (from, to) = change.edge();
        if self == from {
            Ok(to)
        } else {
            Err(UnitUnavailable { from: self, to })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_change_starts_from_one_status_only() {
        for change in UnitChange::ALL {
            let starts = UnitStatus::ALL
                .into_iter()
                .filter(|status| status.apply(change).is_ok())
                .count();
            assert_eq!(starts, 1, "{change:?}");
        }
    }

    #[test]
    fn written_off_has_no_way_out() {
        for change in UnitChange::ALL {
            assert!(UnitStatus::WrittenOff.apply(change).is_err(), "{change:?}");
        }
    }

    #[test]
    fn the_status_edges_people_ask_for_are_changes_too() {
        for from in UnitStatus::ALL {
            for to in UnitStatus::ALL {
                if from.change_to(to).is_ok() {
                    assert!(
                        UnitChange::ALL.iter().any(|c| c.edge() == (from, to)),
                        "{from} -> {to}"
                    );
                }
            }
        }
    }
}
