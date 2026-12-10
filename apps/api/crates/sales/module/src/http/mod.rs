//! `/sales/*`, `/customers/*` and `/receivables/*` routes.

mod customers;
mod fiado;
mod sales;

pub use customers::{CreateCustomerRequest, UpdateCustomerRequest};
pub use fiado::CustomerPaymentRequest;
pub use sales::{
    CancelSaleRequest, CreateSaleRequest, DiscountRequest, InstallmentsRequest, MoneyRowRequest,
};

use axum::extract::FromRef;
use platform::auth::store::AuthStore;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::app::SalesDeps;

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    SalesDeps: FromRef<S>,
    AuthStore: FromRef<S>,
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
}
