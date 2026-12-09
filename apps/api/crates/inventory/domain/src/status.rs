//! A unit's life cycle. Mirrors the `units_guard` trigger (migration 0014):
//! a test runs every pair of statuses through both and requires the same
//! answer. The database is the guard; Rust uses this to explain a refusal
//! ("already sold") and to name what a write path may do.

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UnitStatus {
    InStock,
    /// Between stores (phase B: transfers).
    InTransit,
    Sold,
    WrittenOff,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("unknown unit status {0:?}, expected in_stock, in_transit, sold or written_off")]
pub struct UnknownUnitStatus(pub String);

/// A status change outside the life cycle; `Display` says why in the words
/// the API returns ("already sold").
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("{}", self.from.why_not())]
pub struct UnitUnavailable {
    pub from: UnitStatus,
    pub to: UnitStatus,
}

impl UnitStatus {
    pub const ALL: [UnitStatus; 4] = [
        UnitStatus::InStock,
        UnitStatus::InTransit,
        UnitStatus::Sold,
        UnitStatus::WrittenOff,
    ];

    /// The `units.status` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InStock => "in_stock",
            Self::InTransit => "in_transit",
            Self::Sold => "sold",
            Self::WrittenOff => "written_off",
        }
    }

    /// ```
    /// use inventory_domain::UnitStatus;
    /// assert_eq!(UnitStatus::parse("sold").unwrap(), UnitStatus::Sold);
    /// ```
    pub fn parse(raw: &str) -> Result<Self, UnknownUnitStatus> {
        Self::ALL
            .into_iter()
            .find(|status| status.as_str() == raw)
            .ok_or_else(|| UnknownUnitStatus(raw.to_owned()))
    }

    /// The next status, if the life cycle has that edge. Every change must
    /// move: a repeated status is refused (nothing is sold twice).
    ///
    /// ```
    /// use inventory_domain::UnitStatus;
    /// assert!(UnitStatus::InStock.change_to(UnitStatus::Sold).is_ok());
    /// assert!(UnitStatus::Sold.change_to(UnitStatus::Sold).is_err());
    /// ```
    pub fn change_to(self, to: UnitStatus) -> Result<UnitStatus, UnitUnavailable> {
        use UnitStatus::{InStock, InTransit, Sold, WrittenOff};
        match (self, to) {
            (InStock, WrittenOff | Sold | InTransit) | (InTransit | Sold, InStock) => Ok(to),
            _ => Err(UnitUnavailable { from: self, to }),
        }
    }

    /// ```
    /// use inventory_domain::UnitStatus;
    /// let refused = UnitStatus::Sold.write_off().unwrap_err();
    /// assert_eq!(refused.to_string(), "already sold");
    /// ```
    pub fn write_off(self) -> Result<UnitStatus, UnitUnavailable> {
        self.change_to(UnitStatus::WrittenOff)
    }

    /// Why a unit in this status can't make a change (the target doesn't
    /// matter for the edges that exist).
    fn why_not(self) -> &'static str {
        match self {
            Self::Sold => "already sold",
            Self::WrittenOff => "already written off",
            Self::InTransit => "in transit between stores",
            Self::InStock => "already in stock",
        }
    }
}

impl fmt::Display for UnitStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn written_off_is_final_and_nothing_repeats() {
        for to in UnitStatus::ALL {
            assert!(UnitStatus::WrittenOff.change_to(to).is_err(), "{to}");
        }
        for status in UnitStatus::ALL {
            assert!(status.change_to(status).is_err(), "{status}");
        }
    }

    #[test]
    fn refusals_say_why() {
        assert_eq!(
            UnitStatus::WrittenOff.write_off().unwrap_err().to_string(),
            "already written off"
        );
        assert_eq!(
            UnitStatus::InTransit.write_off().unwrap_err().to_string(),
            "in transit between stores"
        );
        assert_eq!(UnitStatus::InStock.write_off(), Ok(UnitStatus::WrittenOff));
    }
}
