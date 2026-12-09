//! Catalog: brands, categories, tags, products, variants, barcodes, sale
//! prices (with history) and product photos.

mod app;
pub mod http;
mod infra;
mod storage;

pub use app::CatalogDeps;
pub use app::refs::{
    CatalogLookupError, ProductRef, VariantFacts, VariantRef, search_variant_ids, variant_facts,
};
pub use app::views::{NamedRef, UserRef};
pub use infra::local_storage::LocalPhotoStorage;
pub use storage::{PhotoStorage, StorageError, StorageFuture, StorageKey};
