//! Sales: customers, sales of units in stock in one store (lines with the
//! price and cost at sale time, discount, payments) and their cancellation
//! (units back in stock, money refunded). Units change only through
//! `inventory`'s lib.rs, inside the sale's transaction.

mod app;
pub mod http;
mod infra;

pub use app::SalesDeps;
