//! Inventory rules with no I/O: unit codes (with their check character),
//! the unit life cycle, and what valid stock entries and write-offs are.
//! Each rule is at least as strict as the matching table CHECK or trigger
//! (migrations 0013–0014); tests in the inventory module check them against
//! the database.

mod code;
mod documents;
mod status;

pub use code::{CODE_ALPHABET, CODE_LEN, QR_PREFIX, UnitCode, UnitCodeError};
pub use documents::{
    EARLIEST_EXPIRY, EntryItem, LATEST_EXPIRY, MAX_ENTRY_ITEMS, MAX_LOT_CODE_CHARS,
    MAX_UNITS_PER_ITEM, MAX_WRITE_OFF_UNITS, RawEntryItem, WriteOffReason, WriteOffRequest,
    parse_entry_items, parse_expiry, parse_note, parse_write_off,
};
pub use status::{UnitStatus, UnitUnavailable, UnknownUnitStatus};

use catalog_domain::CatalogRuleError;

/// Every inventory input rule violation. Messages name the field, the
/// expected shape and the offending value.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum InventoryRuleError {
    #[error(transparent)]
    Text(#[from] CatalogRuleError),
    #[error(transparent)]
    Code(#[from] UnitCodeError),
    #[error("items must have between 1 and {MAX_ENTRY_ITEMS} entries, got {count}")]
    ItemCount { count: usize },
    #[error("items[{index}]: {message}")]
    Item { index: usize, message: String },
    #[error("unit_codes must have between 1 and {MAX_WRITE_OFF_UNITS} codes, got {count}")]
    WriteOffSize { count: usize },
    #[error("unit code {0} is listed more than once")]
    RepeatedCode(String),
    #[error("reason {0:?} is unknown, expected damaged, expired, gift, own_use, lost or other")]
    UnknownReason(String),
    #[error("reason \"other\" needs a note saying what happened")]
    NoteRequired,
}
