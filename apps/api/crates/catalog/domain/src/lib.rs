//! Catalog rules with no I/O: what valid names, labels, descriptions,
//! barcodes (GTIN), net contents, prices and photos are, and which variant
//! sets a product may have. Each rule is at least as strict as the matching
//! table CHECK (migrations 0010, 0030), so a value that passes here never fails in
//! Postgres (a test in the catalog module checks it against the database).

mod gtin;
mod label_order;
mod net_content;
mod photo;
mod tags;
mod text;
mod variant_net_content;
mod variants;

pub use gtin::Gtin;
pub use label_order::label_sort_key;
pub use net_content::{MAX_NET_CONTENT, NetContent, NetUnit};
pub use photo::{ImageFormat, MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, MAX_PHOTOS_PER_PRODUCT, PhotoFacts};
pub use tags::{MAX_TAGS_PER_PRODUCT, parse_tag_names};
pub use text::{
    CatalogName, Description, FreeText, MAX_DESCRIPTION_CHARS, MAX_LABEL_CHARS, MAX_NAME_CHARS,
    MAX_NOTE_CHARS, MAX_PRODUCT_NAME_CHARS, ProductName, SearchText, VariantLabel,
};
pub use variant_net_content::{MAX_NET_CONTENT_TENTHS, NetContentUnit, VariantNetContent};
pub use variants::{
    MAX_VARIANTS_PER_PRODUCT, check_active_labels, check_distinct_barcodes, check_new_variants,
    sale_price,
};

/// Every catalog rule violation. Messages name the field and the expected
/// shape, and quote the offending value (none of these are secrets).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CatalogRuleError {
    #[error("{field} {value:?} is invalid: {reason}")]
    InvalidText {
        field: &'static str,
        value: String,
        reason: &'static str,
    },
    #[error("barcode {value:?} is invalid: {reason}")]
    InvalidBarcode { value: String, reason: &'static str },
    #[error(
        "net_content amount_tenths must be between 1 and {max} (0.1 to 100000 g or ml), got {value}",
        max = MAX_NET_CONTENT_TENTHS
    )]
    InvalidNetContentAmount { value: i64 },
    #[error("net_content unit {value:?} is invalid: expected \"g\" or \"ml\"")]
    InvalidNetContentUnit { value: String },
    #[error("net_content needs both amount_tenths and unit, or neither: {missing} is missing")]
    NetContentHalfSet { missing: &'static str },
    #[error("sale_price_cents must be >= 0, got {value}")]
    InvalidPrice { value: i64 },
    #[error("net_content {amount} {unit} is invalid: {reason}")]
    InvalidNetContent {
        amount: String,
        unit: &'static str,
        reason: &'static str,
    },
    #[error("{0}")]
    Variants(String),
    #[error("tags: {0}")]
    Tags(String),
    #[error("file: {0}")]
    Photo(String),
}
