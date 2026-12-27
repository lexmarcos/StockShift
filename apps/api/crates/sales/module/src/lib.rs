//! Sales: customers, sales of units in stock in one store (lines with the
//! price and cost at sale time, discount, payments) and their cancellation
//! (units back in stock, money refunded); fiado, and what customers owed
//! before the app; charging by an InfinitePay link. Units change only through
//! `inventory`'s lib.rs, inside the sale's transaction.

mod app;
mod gateway;
pub mod http;
mod infra;

pub use app::SalesDeps;
pub use app::charge_returns::{
    CHARGE_RETURN_RETENTION, CHARGE_RETURN_WINDOW, CHARGE_RETURNS_PER_IP, prune_charge_returns,
};
pub use app::error::PAYMENT_LINKS_NOT_CONFIGURED;
pub use gateway::{
    CheckoutUrl, GatewayError, GatewayFuture, LinkOrder, PaymentLinkAccount, PaymentLinkGateway,
};
pub use infra::infinitepay::{
    INFINITEPAY_API_BASE, InfinitePayLinks, InfinitePaySettings, LINK_TIMEOUT,
};
