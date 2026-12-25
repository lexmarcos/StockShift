//! Inventory: stores and their members, store prices, lots, units (one row
//! per physical item, with its printed code), stock entries, write-offs and
//! the movement history. Stock is the count of units in stock.

mod app;
mod codes;
pub mod http;
mod infra;

pub use app::InventoryDeps;
pub use app::report_views::ReportPeriod;
pub use app::selling::{
    SaleTime, SaleUnit, SellingError, UnitsForSale, lock_units_for_sale, lots, return_sold_units,
    unit_for_sale,
};
pub use app::shelf_stock::{ShelfStock, shelf_stock};
pub use app::views::{Lot, StoreRef};
pub use codes::{CodeSourceError, UnitCodeSource};
pub use infra::local_date::local_date;
pub use infra::os_codes::OsUnitCodes;
