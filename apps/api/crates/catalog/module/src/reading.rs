//! Port for reading a product photo with a vision model. The catalog owns
//! it; the server picks the adapter ([`crate::OpenAiPhotoReader`] when an
//! API key is configured, none otherwise). What the model says is only a
//! suggestion: the use case validates every field and drops what fails.

use std::fmt;
use std::future::Future;
use std::pin::Pin;

use serde::Deserialize;

/// What the model is shown: the photo plus the company's own names, so it
/// picks from them instead of inventing new ones.
#[derive(Clone)]
pub struct PhotoReadingRequest {
    /// JPEG, PNG or WebP bytes, already sniffed.
    pub image: Vec<u8>,
    /// `image/jpeg`, `image/png` or `image/webp`, from the sniff.
    pub content_type: &'static str,
    pub brands: Vec<String>,
    /// "Parent > Child" for subcategories, "Parent" for top-level ones.
    pub categories: Vec<String>,
    pub tags: Vec<String>,
}

impl fmt::Debug for PhotoReadingRequest {
    // Never the image: it would flood the log and may show a person.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PhotoReadingRequest")
            .field("image_bytes", &self.image.len())
            .field("content_type", &self.content_type)
            .field("brands", &self.brands.len())
            .field("categories", &self.categories.len())
            .field("tags", &self.tags.len())
            .finish()
    }
}

/// The model's answer, field for field as the JSON schema asks for it.
/// Unchecked: names may be unknown, the barcode may fail its check digit.
/// The schema's `notes` is not read: it only keeps remarks out of the
/// fields that are used.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct ModelReading {
    pub visible_text: Vec<String>,
    pub name: Option<String>,
    /// The size as printed ("CONTEÚDO 400 ml"); must be in `visible_text`.
    pub net_content_text: Option<String>,
    pub net_content_amount: Option<f64>,
    /// "ml" or "g" by the schema; anything else is dropped later.
    pub net_content_unit: Option<String>,
    pub brand: Option<String>,
    pub brand_on_label: Option<String>,
    pub product_type: Option<String>,
    pub audience: Option<String>,
    pub category: Option<String>,
    pub tags: Vec<String>,
    pub description: Option<String>,
    pub barcode: Option<String>,
    pub uncertain: Vec<ReadField>,
    pub is_product: bool,
}

/// The fields the model may flag as uncertain, by their schema names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadField {
    Name,
    NetContent,
    Brand,
    ProductType,
    Audience,
    Category,
    Tags,
    Description,
    Barcode,
}

impl ReadField {
    /// Every field, in schema order (the `uncertain` enum).
    pub const ALL: [Self; 9] = [
        Self::Name,
        Self::NetContent,
        Self::Brand,
        Self::ProductType,
        Self::Audience,
        Self::Category,
        Self::Tags,
        Self::Description,
        Self::Barcode,
    ];

    pub const fn schema_name(self) -> &'static str {
        match self {
            Self::Name => "name",
            Self::NetContent => "net_content",
            Self::Brand => "brand",
            Self::ProductType => "product_type",
            Self::Audience => "audience",
            Self::Category => "category",
            Self::Tags => "tags",
            Self::Description => "description",
            Self::Barcode => "barcode",
        }
    }
}

/// Why no reading came back. The text goes to the log, never to the client.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ReadingError {
    #[error("photo reader: no answer within {0} s")]
    Timeout(u64),
    #[error("photo reader: {0}")]
    Upstream(String),
    #[error("photo reader: the model refused: {0}")]
    Refused(String),
    #[error("photo reader: answer cut short ({0})")]
    Incomplete(String),
}

/// What every reader returns: boxed so the port is object-safe.
pub type ReadingFuture<'a> =
    Pin<Box<dyn Future<Output = Result<ModelReading, ReadingError>> + Send + 'a>>;

/// Reads a product photo.
///
/// ```ignore
/// let reading = reader.read(&request).await?;
/// ```
pub trait ProductPhotoReader: Send + Sync + fmt::Debug {
    fn read<'a>(&'a self, request: &'a PhotoReadingRequest) -> ReadingFuture<'a>;
}
