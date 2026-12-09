//! `/stores/*`, `/users/{id}/stores` and `/stock/*` routes.

mod stock;
mod stores;

pub use stock::{CreateEntryRequest, CreateWriteOffRequest, EntryItemRequest};
pub use stores::{MembersRequest, StoreNameRequest, StorePriceRequest};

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
}
