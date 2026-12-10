//! Input rules for transfers and stock counts, at least as strict as their
//! table CHECKs (migrations 0015, 0017).

use catalog_domain::FreeText;
use uuid::Uuid;

use crate::InventoryRuleError;
use crate::code::UnitCode;
use crate::documents::{parse_note, parse_unit_codes};

/// A validated transfer: two different stores, 1..=200 distinct codes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewTransfer {
    pub from_store: Uuid,
    pub to_store: Uuid,
    pub codes: Vec<UnitCode>,
    pub note: Option<FreeText>,
}

/// ```
/// use inventory_domain::parse_transfer;
/// let (a, b) = (uuid::Uuid::from_u128(1), uuid::Uuid::from_u128(2));
/// assert!(parse_transfer(a, b, &["7K3QX9M"], None).is_ok());
/// assert!(parse_transfer(a, a, &["7K3QX9M"], None).is_err());
/// ```
pub fn parse_transfer(
    from_store: Uuid,
    to_store: Uuid,
    raw_codes: &[&str],
    note: Option<&str>,
) -> Result<NewTransfer, InventoryRuleError> {
    if from_store == to_store {
        return Err(InventoryRuleError::SameStore(from_store));
    }
    Ok(NewTransfer {
        from_store,
        to_store,
        codes: parse_unit_codes(raw_codes)?,
        note: parse_note(note)?,
    })
}

/// What happens to units still in transit when a transfer is completed
/// (`transfers.missing_resolution`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransferMissing {
    /// Back in stock at the origin.
    Return,
    /// Written off at the origin, reason `lost`.
    Lost,
}

impl TransferMissing {
    pub const ALL: [TransferMissing; 2] = [Self::Return, Self::Lost];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Return => "return",
            Self::Lost => "lost",
        }
    }

    /// ```
    /// use inventory_domain::TransferMissing;
    /// assert_eq!(TransferMissing::parse("lost").unwrap(), TransferMissing::Lost);
    /// assert!(TransferMissing::parse("keep").is_err());
    /// ```
    pub fn parse(raw: &str) -> Result<Self, InventoryRuleError> {
        Self::ALL
            .into_iter()
            .find(|missing| missing.as_str() == raw)
            .ok_or_else(|| InventoryRuleError::UnknownMissing(raw.to_owned(), "return or lost"))
    }
}

/// What a count's closing does with the units it expected but didn't find
/// (`stock_counts.missing_resolution`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CountMissing {
    /// Written off in one write-off naming the count, reason `lost`.
    WriteOff,
    /// Left in stock as they are.
    Keep,
}

impl CountMissing {
    pub const ALL: [CountMissing; 2] = [Self::WriteOff, Self::Keep];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::WriteOff => "write_off",
            Self::Keep => "keep",
        }
    }

    /// ```
    /// use inventory_domain::CountMissing;
    /// assert_eq!(CountMissing::parse("keep").unwrap(), CountMissing::Keep);
    /// assert!(CountMissing::parse("lost").is_err());
    /// ```
    pub fn parse(raw: &str) -> Result<Self, InventoryRuleError> {
        Self::ALL
            .into_iter()
            .find(|missing| missing.as_str() == raw)
            .ok_or_else(|| InventoryRuleError::UnknownMissing(raw.to_owned(), "write_off or keep"))
    }
}

/// A count's closing decision.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CountClosing {
    pub missing: CountMissing,
    /// Move scanned units in stock in another (accessible) store here.
    pub bring_here: bool,
}

/// ```
/// use inventory_domain::{CountMissing, parse_count_closing};
/// let closing = parse_count_closing("write_off", true).unwrap();
/// assert_eq!(closing.missing, CountMissing::WriteOff);
/// ```
pub fn parse_count_closing(
    missing: &str,
    bring_here: bool,
) -> Result<CountClosing, InventoryRuleError> {
    Ok(CountClosing {
        missing: CountMissing::parse(missing)?,
        bring_here,
    })
}
