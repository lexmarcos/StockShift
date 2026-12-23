//! Catalog: brands, categories, tags, products, variants, barcodes, sale
//! prices (with history) and product photos.

mod app;
pub mod http;
mod infra;
mod reading;
mod storage;

pub use app::CatalogDeps;
pub use app::error::READING_NOT_CONFIGURED;
pub use app::photo_readings::{
    PHOTO_READING_RETENTION, PHOTO_READING_WINDOW, PHOTO_READINGS_PER_WINDOW, prune_photo_readings,
};
pub use app::reading_check::{PhotoReading, ReadingField};
pub use app::refs::{
    CatalogLookupError, ProductRef, ProductVariants, VariantFacts, VariantRef, cover_photos,
    product_variants, search_variant_ids, variant_facts,
};
pub use app::views::{NamedRef, PhotoView, UserRef};
pub use infra::local_storage::LocalPhotoStorage;
pub use infra::openai_reader::{
    OPENAI_API_BASE, OPENROUTER_API_BASE, OpenAiPhotoReader, READING_TIMEOUT,
};
pub use infra::openai_request::OpenAiModel;
pub use infra::r2_storage::{R2_REGION, R2PhotoStorage, R2Settings};
pub use platform::secret::SecretText;
pub use reading::{
    ModelNetContent, ModelReading, ModelUnit, PhotoReadingRequest, ProductPhotoReader, ReadField,
    ReadingError, ReadingFuture,
};
pub use storage::{PhotoStorage, StorageError, StorageFuture, StorageKey};
