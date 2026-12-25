//! `/stores/*`, `/users/{id}/stores`, `/stock/*` routes (entries,
//! write-offs, views, transfers, counts) and the stock's `/reports/*`.

mod counts;
mod reports;
mod stock;
mod stores;
mod transfers;

pub use counts::{CloseCountRequest, CreateCountRequest, ScanUnitsRequest};
pub use stock::{CreateEntryRequest, CreateWriteOffRequest, EntryItemRequest};
pub use stores::{MembersRequest, StoreNameRequest, StorePriceRequest};
pub use transfers::{CompleteTransferRequest, CreateTransferRequest, ReceiveUnitsRequest};

use axum::extract::FromRef;
use platform::auth::store::AuthStore;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::app::InventoryDeps;

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    InventoryDeps: FromRef<S>,
    AuthStore: FromRef<S>,
{
    OpenApiRouter::new()
        .routes(routes!(stores::list_stores, stores::create_store))
        .routes(routes!(stores::rename_store))
        .routes(routes!(stores::archive_store))
        .routes(routes!(stores::unarchive_store))
        .routes(routes!(stores::list_members, stores::replace_members))
        .routes(routes!(stores::user_stores))
        .routes(routes!(stores::list_prices))
        .routes(routes!(stores::set_price, stores::remove_price))
        .routes(routes!(stock::create_entry, stock::list_entries))
        .routes(routes!(stock::show_entry))
        .routes(routes!(stock::lookup_unit))
        .routes(routes!(stock::create_write_off))
        .routes(routes!(stock::variant_stock))
        .routes(routes!(stock::overview))
        .routes(routes!(stock::product_stock))
        .routes(routes!(stock::last_costs))
        .routes(routes!(
            transfers::create_transfer,
            transfers::list_transfers
        ))
        .routes(routes!(transfers::show_transfer))
        .routes(routes!(transfers::receive_units))
        .routes(routes!(transfers::complete_transfer))
        .routes(routes!(transfers::transfer_destinations))
        .routes(routes!(counts::create_count, counts::list_counts))
        .routes(routes!(counts::show_count))
        .routes(routes!(counts::scan_units))
        .routes(routes!(counts::close_count))
        .routes(routes!(reports::expiring_report))
        .routes(routes!(reports::stock_value))
        .routes(routes!(reports::losses))
}
