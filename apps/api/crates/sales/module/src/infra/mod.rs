//! sqlx repositories, always inside a TenantTx (RLS: own company, own
//! stores). Crate-private: other modules never reach the sales tables, and
//! these never reach theirs (units change through `inventory`'s lib.rs).

pub(crate) mod card_charges;
pub(crate) mod charge_returns;
pub(crate) mod customer_payments;
pub(crate) mod customers;
pub(crate) mod fiado;
pub(crate) mod sale_reads;
pub(crate) mod sales;
