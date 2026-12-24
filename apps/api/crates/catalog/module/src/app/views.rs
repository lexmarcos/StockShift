//! What the catalog returns. Serialized as-is by the HTTP layer.

use catalog_domain::{CatalogRuleError, NetContentUnit, VariantNetContent};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, ToSchema)]
#[schema(as = Brand)]
pub struct BrandView {
    pub id: Uuid,
    pub name: String,
    /// Products using this brand, archived ones included (a brand in use
    /// can't be deleted).
    pub product_count: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CategoryNode {
    pub id: Uuid,
    pub name: String,
    pub parent_id: Option<Uuid>,
    /// Products in this category and, for a top-level category, in its
    /// subcategories (the same set `category_id` filters), archived included.
    pub product_count: i64,
    /// Subcategories sorted by name; always empty on a subcategory.
    #[schema(no_recursion)]
    pub children: Vec<CategoryNode>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[schema(as = Tag)]
pub struct TagView {
    pub id: Uuid,
    pub name: String,
    pub product_count: i64,
}

/// `{ id, name }` of a brand, category or tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct NamedRef {
    pub id: Uuid,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CategoryRef {
    pub id: Uuid,
    pub name: String,
    /// The top-level category when this is a subcategory.
    pub parent: Option<NamedRef>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[schema(as = Photo)]
pub struct PhotoView {
    pub id: Uuid,
    /// `/catalog/photos/{id}` (the web prefixes its API base).
    pub url: String,
    pub content_type: String,
    pub width: i32,
    pub height: i32,
}

impl PhotoView {
    pub(crate) fn new(id: Uuid, content_type: String, width: i32, height: i32) -> Self {
        Self {
            id,
            url: format!("/catalog/photos/{id}"),
            content_type,
            width,
            height,
        }
    }
}

/// What the package says it holds, exactly: 3,5 g is
/// `{"amount_tenths": 35, "unit": "g"}`, 100 ml `{"amount_tenths": 1000, "unit": "ml"}`.
/// Amount and unit always come together; `null` when unknown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[schema(as = NetContent)]
pub struct NetContentView {
    /// Tenths of the unit: 1 to 1000000 (0,1 to 100000).
    pub amount_tenths: i64,
    pub unit: NetContentUnitView,
}

/// Grams or millilitres.
// Read through `catalog_domain::NetContentUnit::parse` (`try_from`): serde's
// own enum reading answers null with a syntax error, which the body
// extractor reports as "malformed JSON body" without naming the field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase", try_from = "String")]
#[schema(as = NetContentUnit)]
pub enum NetContentUnitView {
    G,
    Ml,
}

impl TryFrom<String> for NetContentUnitView {
    type Error = CatalogRuleError;

    fn try_from(code: String) -> Result<Self, CatalogRuleError> {
        NetContentUnit::parse(&code).map(Self::from)
    }
}

impl From<NetContentUnit> for NetContentUnitView {
    fn from(unit: NetContentUnit) -> Self {
        match unit {
            NetContentUnit::Grams => Self::G,
            NetContentUnit::Milliliters => Self::Ml,
        }
    }
}

impl From<NetContentUnitView> for NetContentUnit {
    fn from(unit: NetContentUnitView) -> Self {
        match unit {
            NetContentUnitView::G => Self::Grams,
            NetContentUnitView::Ml => Self::Milliliters,
        }
    }
}

impl NetContentView {
    pub(crate) fn parse(self) -> Result<VariantNetContent, CatalogRuleError> {
        VariantNetContent::new(self.amount_tenths, self.unit.into())
    }
}

impl From<VariantNetContent> for NetContentView {
    fn from(content: VariantNetContent) -> Self {
        Self {
            amount_tenths: i64::from(content.tenths()),
            unit: content.unit().into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[schema(as = Variant)]
pub struct VariantView {
    pub id: Uuid,
    pub label: Option<String>,
    pub net_content: Option<NetContentView>,
    pub sale_price_cents: i64,
    /// Sorted.
    pub barcodes: Vec<String>,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[schema(as = Product)]
pub struct ProductView {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub brand: Option<NamedRef>,
    pub category: Option<CategoryRef>,
    /// Sorted by name.
    pub tags: Vec<NamedRef>,
    /// In display order; the first is the cover.
    pub photos: Vec<PhotoView>,
    /// Active first, then by label.
    pub variants: Vec<VariantView>,
    pub archived: bool,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProductSummary {
    pub id: Uuid,
    pub name: String,
    pub brand: Option<NamedRef>,
    pub category: Option<CategoryRef>,
    pub cover_photo: Option<PhotoView>,
    /// Active variants.
    pub variant_count: i64,
    /// Over active variants.
    pub price_min_cents: i64,
    pub price_max_cents: i64,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProductPage {
    pub items: Vec<ProductSummary>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[schema(as = PriceChange)]
pub struct PriceChangeView {
    pub sale_price_cents: i64,
    #[serde(with = "time::serde::rfc3339")]
    pub changed_at: OffsetDateTime,
    pub changed_by: UserRef,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UserRef {
    pub id: Uuid,
    pub display_name: String,
}

/// What a scanned barcode identifies.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BarcodeMatch {
    pub product: ProductSummary,
    pub variant: VariantView,
}
