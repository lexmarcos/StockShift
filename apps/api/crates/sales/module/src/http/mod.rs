//! `/sales/*`, `/customers/*`, `/receivables/*`, `/card-charges/*`,
//! `/payment-links/*` and the sales' `/reports/*` routes, and the public `/card-charge-returns`.

mod charges;
mod customers;
mod fiado;
mod old_debts;
mod payment_links;
mod reports;
mod sales;

pub use charges::{CardChargeRequest, CardChargeReturnRequest};
pub use customers::{CreateCustomerRequest, UpdateCustomerRequest};
pub use fiado::CustomerPaymentRequest;
pub use old_debts::{OldDebtLineRequest, OldDebtRequest, VoidOldDebtRequest};
pub use payment_links::{ConfirmPaymentLinkRequest, CreatePaymentLinkRequest};
pub use sales::{
    CancelSaleRequest, CreateSaleRequest, DiscountRequest, InstallmentsRequest, MoneyRowRequest,
};

use axum::extract::FromRef;
use platform::auth::store::AuthStore;
use platform::client_ip::ClientIpSource;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::app::SalesDeps;

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    SalesDeps: FromRef<S>,
    AuthStore: FromRef<S>,
    ClientIpSource: FromRef<S>,
{
    OpenApiRouter::new()
        .routes(routes!(sales::unit_for_sale))
        .routes(routes!(sales::create_sale, sales::list_sales))
        .routes(routes!(sales::show_sale))
        .routes(routes!(sales::cancel_sale))
        .routes(routes!(
            customers::list_customers,
            customers::create_customer
        ))
        .routes(routes!(
            customers::show_customer,
            customers::update_customer
        ))
        .routes(routes!(customers::archive_customer))
        .routes(routes!(customers::unarchive_customer))
        .routes(routes!(fiado::customer_account))
        .routes(routes!(fiado::receive_payment))
        .routes(routes!(fiado::late_receivables))
        .routes(routes!(old_debts::record_old_debt))
        .routes(routes!(old_debts::void_old_debt))
        .routes(routes!(
            charges::create_card_charge,
            charges::list_card_charges
        ))
        .routes(routes!(charges::show_card_charge))
        .routes(routes!(charges::approve_card_charge))
        .routes(routes!(charges::decline_card_charge))
        .routes(routes!(charges::refund_card_charge))
        .routes(routes!(charges::return_card_charge))
        .routes(routes!(payment_links::payment_link_availability))
        .routes(routes!(
            payment_links::create_payment_link,
            payment_links::list_payment_links
        ))
        .routes(routes!(payment_links::show_payment_link))
        .routes(routes!(payment_links::retry_payment_link_url))
        .routes(routes!(payment_links::confirm_payment_link))
        .routes(routes!(payment_links::give_up_payment_link))
        .routes(routes!(payment_links::sell_payment_link))
        .routes(routes!(payment_links::refund_payment_link))
        .routes(routes!(reports::month_report))
        .routes(routes!(reports::sales_by_brand))
        .routes(routes!(reports::sales_by_product))
        .routes(routes!(reports::fiado_report))
        .routes(routes!(reports::running_low))
}
