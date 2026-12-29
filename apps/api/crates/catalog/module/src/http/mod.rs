//! `/catalog/*` routes. Reads need a session (`AuthContext`); writes need
//! `catalog.manage` (`Authorized<CatalogManage>`).

mod photo_readings;
mod photos;
mod products;
mod taxonomy;

pub use photo_readings::PhotoReadingUpload;
pub use photos::{PhotoOrderRequest, PhotoUpload};
pub use products::{
    CreateProductRequest, NewVariantRequest, ProductListQuery, ProductsNamedQuery,
    UpdateProductRequest, UpdateVariantRequest,
};
pub use taxonomy::{CreateCategoryRequest, NameRequest};

use axum::extract::{DefaultBodyLimit, FromRef};
use platform::auth::store::AuthStore;
use platform::upload::MULTIPART_FRAMING;
use serde::{Deserialize, Deserializer};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::app::CatalogDeps;

/// Photo upload bodies: the 5 MiB file plus room for multipart framing.
/// The exact file limit is checked on the field itself.
const UPLOAD_BODY_LIMIT: usize = catalog_domain::MAX_PHOTO_BYTES + MULTIPART_FRAMING;

pub fn router<S>() -> OpenApiRouter<S>
where
    S: Clone + Send + Sync + 'static,
    CatalogDeps: FromRef<S>,
    AuthStore: FromRef<S>,
{
    // Only the routes that take a photo get the larger body limit.
    let uploads = OpenApiRouter::new()
        .routes(routes!(photos::upload_photo))
        .routes(routes!(photo_readings::read_photo))
        .layer(DefaultBodyLimit::max(UPLOAD_BODY_LIMIT));
    OpenApiRouter::new()
        .routes(routes!(taxonomy::list_brands, taxonomy::create_brand))
        .routes(routes!(taxonomy::add_suggested_brands))
        .routes(routes!(taxonomy::rename_brand, taxonomy::delete_brand))
        .routes(routes!(
            taxonomy::list_categories,
            taxonomy::create_category
        ))
        .routes(routes!(taxonomy::add_suggested_categories))
        .routes(routes!(
            taxonomy::rename_category,
            taxonomy::delete_category
        ))
        .routes(routes!(taxonomy::list_tags))
        .routes(routes!(taxonomy::delete_tag))
        .routes(routes!(products::list_products, products::create_product))
        .routes(routes!(products::list_products_named))
        .routes(routes!(products::show_product, products::update_product))
        .routes(routes!(products::archive_product))
        .routes(routes!(products::unarchive_product))
        .routes(routes!(products::add_variant))
        .routes(routes!(products::update_variant))
        .routes(routes!(products::archive_variant))
        .routes(routes!(products::unarchive_variant))
        .routes(routes!(products::price_history))
        .routes(routes!(products::lookup_barcode))
        .routes(routes!(photos::photo_file, photos::delete_photo))
        .routes(routes!(photos::reorder_photos))
        .merge(uploads)
}

/// For PATCH fields where `null` means "clear" and absence means "keep":
/// `#[serde(default, deserialize_with = "nullable")]` on an
/// `Option<Option<T>>` gives `None` (absent), `Some(None)` (null) or
/// `Some(Some(v))`.
fn nullable<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Patch {
        #[serde(default, deserialize_with = "nullable")]
        label: Option<Option<String>>,
    }

    #[test]
    fn nullable_tells_absent_from_null() {
        let parse = |json: &str| serde_json::from_str::<Patch>(json).unwrap().label;
        assert_eq!(parse("{}"), None);
        assert_eq!(parse(r#"{"label":null}"#), Some(None));
        assert_eq!(parse(r#"{"label":"M"}"#), Some(Some("M".to_owned())));
    }
}
