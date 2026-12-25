//! sqlx repositories, always inside a TenantTx (RLS: own company, own
//! stores). Crate-private: other modules never reach the inventory's
//! tables. The code source adapter is public only so the server can build it.

pub(crate) mod counts;
pub(crate) mod directory;
pub(crate) mod entries;
pub(crate) mod last_costs;
pub mod local_date;
pub mod os_codes;
pub(crate) mod prices;
pub(crate) mod report_reads;
pub(crate) mod selling;
pub(crate) mod shelf_stock;
pub(crate) mod stock;
pub(crate) mod stores;
pub(crate) mod transfers;
pub(crate) mod units;
pub(crate) mod write_offs;
