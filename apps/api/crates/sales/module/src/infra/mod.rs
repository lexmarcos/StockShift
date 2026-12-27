//! sqlx repositories, always inside a TenantTx (RLS: own company, own
//! stores), and the InfinitePay adapter. Crate-private: other modules never reach the sales tables, and
//! these never reach theirs (units change through `inventory`'s lib.rs).

pub(crate) mod card_charges;
pub(crate) mod charge_returns;
pub(crate) mod customer_payments;
pub(crate) mod customers;
pub(crate) mod fiado;
pub(crate) mod infinitepay;
pub(crate) mod old_debts;
pub(crate) mod payment_link_reads;
pub(crate) mod payment_links;
pub(crate) mod report_reads;
pub(crate) mod sale_reads;
pub(crate) mod sale_requests;
pub(crate) mod sales;
