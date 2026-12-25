//! Input rules for stock documents: entries (receiving an order) and
//! write-offs. Each is at least as strict as the matching table CHECK
//! (migration 0014), so valid input never turns into a database error.

use std::collections::BTreeSet;

use catalog_domain::{FreeText, MAX_NAME_CHARS, MAX_NOTE_CHARS};
use time::{Date, Month};
use uuid::Uuid;

use crate::InventoryRuleError;
use crate::code::UnitCode;

pub const MAX_ENTRY_ITEMS: usize = 100;
pub const MAX_UNITS_PER_ITEM: i64 = 500;
/// Unit codes per request (write-off, transfer, receipt, count scans).
pub const MAX_UNIT_CODES: usize = 200;
pub const MAX_WRITE_OFF_UNITS: usize = MAX_UNIT_CODES;
/// Lot codes: same length as catalog names (`catalog_text_ok(code, 60, false)`).
pub const MAX_LOT_CODE_CHARS: usize = MAX_NAME_CHARS;
/// Expiry dates the lots table accepts (CHECK on `expires_on`).
pub const EARLIEST_EXPIRY: (i32, Month, u8) = (2000, Month::January, 1);
pub const LATEST_EXPIRY: (i32, Month, u8) = (2199, Month::December, 31);

/// A document note: up to 500 characters, line breaks allowed; blank = none.
///
/// ```
/// assert_eq!(inventory_domain::parse_note(Some("  ")).unwrap(), None);
/// ```
pub fn parse_note(raw: Option<&str>) -> Result<Option<FreeText>, InventoryRuleError> {
    Ok(FreeText::parse_optional("note", raw, MAX_NOTE_CHARS, true)?)
}

/// Why an entry's units came into stock. Both kinds carry their cost; only a
/// purchase is money spent on the day of the entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    /// An order received.
    Purchase,
    /// Stock the company already had before the app.
    Opening,
}

impl EntryKind {
    pub const ALL: [EntryKind; 2] = [Self::Purchase, Self::Opening];

    /// The `stock_entries.kind` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Purchase => "purchase",
            Self::Opening => "opening",
        }
    }

    /// ```
    /// use inventory_domain::EntryKind;
    /// assert_eq!(EntryKind::parse("opening").unwrap(), EntryKind::Opening);
    /// assert!(EntryKind::parse("gift").is_err());
    /// ```
    pub fn parse(raw: &str) -> Result<Self, InventoryRuleError> {
        Self::ALL
            .into_iter()
            .find(|kind| kind.as_str() == raw)
            .ok_or_else(|| InventoryRuleError::UnknownEntryKind(raw.to_owned()))
    }
}

/// One entry line as received, before validation.
#[derive(Debug, Clone)]
pub struct RawEntryItem<'a> {
    pub variant_id: Uuid,
    pub lot_code: Option<&'a str>,
    /// `YYYY-MM-DD`.
    pub expires_on: Option<&'a str>,
    pub quantity: i64,
    pub unit_cost_cents: i64,
}

/// A validated entry line. `quantity` is 1..=500, `unit_cost_cents` >= 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EntryItem {
    pub variant_id: Uuid,
    pub lot_code: Option<FreeText>,
    pub expires_on: Option<Date>,
    pub quantity: u16,
    pub unit_cost_cents: i64,
}

/// 1..=100 items, each valid; errors name the item (`items[2].quantity`).
///
/// ```
/// use inventory_domain::{RawEntryItem, parse_entry_items};
/// let raw = RawEntryItem { variant_id: uuid::Uuid::nil(), lot_code: Some(" L1 "),
///     expires_on: Some("2027-03-31"), quantity: 2, unit_cost_cents: 4990 };
/// let items = parse_entry_items(&[raw]).unwrap();
/// assert_eq!(items[0].lot_code.as_ref().unwrap().as_str(), "L1");
/// ```
pub fn parse_entry_items(raw: &[RawEntryItem<'_>]) -> Result<Vec<EntryItem>, InventoryRuleError> {
    if raw.is_empty() || raw.len() > MAX_ENTRY_ITEMS {
        return Err(InventoryRuleError::ItemCount { count: raw.len() });
    }
    raw.iter()
        .enumerate()
        .map(|(index, item)| parse_item(index, item))
        .collect()
}

fn parse_item(index: usize, raw: &RawEntryItem<'_>) -> Result<EntryItem, InventoryRuleError> {
    let invalid = |message: String| InventoryRuleError::Item { index, message };
    let quantity = u16::try_from(raw.quantity)
        .ok()
        .filter(|q| (1..=MAX_UNITS_PER_ITEM).contains(&i64::from(*q)))
        .ok_or_else(|| {
            invalid(format!(
                "quantity must be between 1 and {MAX_UNITS_PER_ITEM}, got {}",
                raw.quantity
            ))
        })?;
    if raw.unit_cost_cents < 0 {
        let message = format!("unit_cost_cents must be >= 0, got {}", raw.unit_cost_cents);
        return Err(invalid(message));
    }
    let lot_code = FreeText::parse_optional("lot_code", raw.lot_code, MAX_LOT_CODE_CHARS, false)
        .map_err(|error| invalid(error.to_string()))?;
    let expires_on = raw.expires_on.map(parse_expiry).transpose();
    let expires_on = expires_on.map_err(|message| invalid(format!("expires_on {message}")))?;
    Ok(EntryItem {
        variant_id: raw.variant_id,
        lot_code,
        expires_on,
        quantity,
        unit_cost_cents: raw.unit_cost_cents,
    })
}

/// `YYYY-MM-DD`, a real calendar date, 2000-01-01..=2199-12-31.
///
/// ```
/// use inventory_domain::parse_expiry;
/// assert!(parse_expiry("2027-02-28").is_ok());
/// assert!(parse_expiry("2027-02-29").is_err());
/// assert!(parse_expiry("27-02-28").is_err());
/// ```
pub fn parse_expiry(raw: &str) -> Result<Date, String> {
    let invalid =
        || format!("{raw:?} is not a date in YYYY-MM-DD form between 2000-01-01 and 2199-12-31");
    kernel::calendar_date::parse(raw)
        .filter(|date| (bound(EARLIEST_EXPIRY)..=bound(LATEST_EXPIRY)).contains(date))
        .ok_or_else(invalid)
}

fn bound((year, month, day): (i32, Month, u8)) -> Date {
    Date::from_calendar_date(year, month, day).unwrap_or(Date::MIN)
}

/// Why units leave stock without a sale.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteOffReason {
    Damaged,
    Expired,
    Gift,
    OwnUse,
    Lost,
    /// Needs a note saying what happened.
    Other,
}

impl WriteOffReason {
    pub const ALL: [WriteOffReason; 6] = [
        Self::Damaged,
        Self::Expired,
        Self::Gift,
        Self::OwnUse,
        Self::Lost,
        Self::Other,
    ];

    /// The `write_offs.reason` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Damaged => "damaged",
            Self::Expired => "expired",
            Self::Gift => "gift",
            Self::OwnUse => "own_use",
            Self::Lost => "lost",
            Self::Other => "other",
        }
    }

    /// Whether the units were lost; given away and used by the company are
    /// choices, not losses.
    ///
    /// ```
    /// use inventory_domain::WriteOffReason;
    /// assert!(WriteOffReason::Expired.is_loss());
    /// assert!(!WriteOffReason::Gift.is_loss());
    /// ```
    pub const fn is_loss(self) -> bool {
        match self {
            Self::Damaged | Self::Expired | Self::Lost | Self::Other => true,
            Self::Gift | Self::OwnUse => false,
        }
    }

    /// ```
    /// use inventory_domain::WriteOffReason;
    /// assert_eq!(WriteOffReason::parse("own_use").unwrap(), WriteOffReason::OwnUse);
    /// assert!(WriteOffReason::parse("stolen").is_err());
    /// ```
    pub fn parse(raw: &str) -> Result<Self, InventoryRuleError> {
        Self::ALL
            .into_iter()
            .find(|reason| reason.as_str() == raw)
            .ok_or_else(|| InventoryRuleError::UnknownReason(raw.to_owned()))
    }
}

/// A validated write-off request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteOffRequest {
    /// 1..=200 distinct codes, in the order given.
    pub codes: Vec<UnitCode>,
    pub reason: WriteOffReason,
    pub note: Option<FreeText>,
}

/// ```
/// use inventory_domain::parse_write_off;
/// assert!(parse_write_off(&["SS1:7K3QX9M"], "damaged", None).is_ok());
/// assert!(parse_write_off(&["7K3QX9M"], "other", None).is_err());
/// assert!(parse_write_off(&["7K3QX9M", "7k3qx9m"], "lost", None).is_err());
/// ```
pub fn parse_write_off(
    raw_codes: &[&str],
    reason: &str,
    note: Option<&str>,
) -> Result<WriteOffRequest, InventoryRuleError> {
    let codes = parse_unit_codes(raw_codes)?;
    let reason = WriteOffReason::parse(reason)?;
    let note = parse_note(note)?;
    if reason == WriteOffReason::Other && note.is_none() {
        return Err(InventoryRuleError::NoteRequired);
    }
    Ok(WriteOffRequest {
        codes,
        reason,
        note,
    })
}

/// 1..=200 distinct unit codes, bare or `SS1:`-prefixed, in the order given:
/// what a write-off, a transfer, a receipt or a count scan sends.
///
/// ```
/// use inventory_domain::parse_unit_codes;
/// assert_eq!(parse_unit_codes(&["ss1:7k3qx9m"]).unwrap()[0].as_str(), "7K3QX9M");
/// assert!(parse_unit_codes(&[]).is_err());
/// assert!(parse_unit_codes(&["7K3QX9M", "SS1:7K3QX9M"]).is_err());
/// ```
pub fn parse_unit_codes(raw_codes: &[&str]) -> Result<Vec<UnitCode>, InventoryRuleError> {
    if raw_codes.is_empty() || raw_codes.len() > MAX_UNIT_CODES {
        return Err(InventoryRuleError::UnitCodeCount {
            count: raw_codes.len(),
        });
    }
    let codes = raw_codes
        .iter()
        .map(|raw| UnitCode::parse(raw))
        .collect::<Result<Vec<_>, _>>()?;
    let mut seen = BTreeSet::new();
    if let Some(repeated) = codes.iter().find(|code| !seen.insert(*code)) {
        return Err(InventoryRuleError::RepeatedCode(repeated.to_string()));
    }
    Ok(codes)
}
