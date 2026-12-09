//! Inventory: stores and their members, store prices, lots, units (one row
//! per physical item, with its printed code), stock entries, write-offs and
//! the movement history. Stock is the count of units in stock.

mod app;
mod codes;
pub mod http;
mod infra;

pub use app::InventoryDeps;
pub use codes::{CodeSourceError, UnitCodeSource};
pub use infra::os_codes::OsUnitCodes;
