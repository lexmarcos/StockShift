//! What other modules may read from the catalog, inside their own
//! transaction (`TenantTx`, so RLS keeps it to the caller's company). They
//! never touch the catalog's tables: these functions are the boundary.

use std::collections::HashMap;

use catalog_domain::{Gtin, SearchText};
use platform::db::{DbError, TenantTx};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use super::error::CatalogError;
use super::views::{NamedRef, PhotoView};
use crate::infra::refs;

/// A variant as other modules show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct VariantRef {
    pub id: Uuid,
    /// `null` on a product's only, unlabeled variant.
    pub label: Option<String>,
    pub product: ProductRef,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct ProductRef {
    pub id: Uuid,
    pub name: String,
    pub brand: Option<NamedRef>,
}

/// A variant's reference plus what other modules compute with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VariantFacts {
    pub reference: VariantRef,
    /// The catalog's (default) sale price.
    pub sale_price_cents: i64,
    /// Listing order: product name (case- and accent-insensitive), then
    /// label by its numbers ("50 ml" before "100 ml", `label_sort_key`).
    /// Compare as strings; tie-break on the id.
    pub sort_key: String,
}

/// A visible product and all its variants, archived ones included (they
/// may still hold stock).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProductVariants {
    pub product_id: Uuid,
    pub variant_ids: Vec<Uuid>,
}

/// Why a catalog lookup failed.
#[derive(Debug, thiserror::Error)]
pub enum CatalogLookupError {
    /// The search text breaks the search rules; the message names it.
    #[error("{0}")]
    InvalidSearch(String),
    #[error(transparent)]
    Db(#[from] DbError),
}

impl From<CatalogError> for CatalogLookupError {
    fn from(error: CatalogError) -> Self {
        match error {
            CatalogError::Rule(rule) => Self::InvalidSearch(rule.to_string()),
            CatalogError::Db(db) => Self::Db(db),
            other => Self::Db(DbError::Corrupt(other.to_string())),
        }
    }
}

/// The visible variants among `ids` (archived included); unknown or other
/// companies' ids are simply absent.
///
/// ```ignore
/// let facts = catalog::variant_facts(&mut tx, &[variant_id]).await?;
/// ```
pub async fn variant_facts(
    tx: &mut TenantTx,
    ids: &[Uuid],
) -> Result<Vec<VariantFacts>, CatalogLookupError> {
    Ok(refs::facts(tx.conn(), ids).await?)
}

/// The visible products among `ids` (archived included), each with every
/// variant it has; unknown or other companies' ids are simply absent.
///
/// ```ignore
/// let products = catalog::product_variants(&mut tx, &[product_id]).await?;
/// ```
pub async fn product_variants(
    tx: &mut TenantTx,
    ids: &[Uuid],
) -> Result<Vec<ProductVariants>, CatalogLookupError> {
    Ok(refs::product_variants(tx.conn(), ids).await?)
}

/// The cover photo (first by position) of each visible product among `ids`
/// that has one, keyed by product id; other ids are simply absent.
///
/// ```ignore
/// let covers = catalog::cover_photos(&mut tx, &[product_id]).await?;
/// let url = covers.get(&product_id).map(|photo| photo.url.clone());
/// ```
pub async fn cover_photos(
    tx: &mut TenantTx,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, PhotoView>, CatalogLookupError> {
    Ok(refs::covers(tx.conn(), ids).await?.into_iter().collect())
}

/// Ids of the variants a search box text matches: product name or variant
/// label (case- and accent-insensitive) or an exact barcode in any spelling.
/// Blank text is `None` (no filter).
///
/// ```ignore
/// let ids = catalog::search_variant_ids(&mut tx, Some("kaiak")).await?;
/// ```
pub async fn search_variant_ids(
    tx: &mut TenantTx,
    raw: Option<&str>,
) -> Result<Option<Vec<Uuid>>, CatalogLookupError> {
    let Some(search) = SearchText::parse_optional(raw).map_err(CatalogError::from)? else {
        return Ok(None);
    };
    let barcode = Gtin::parse(search.as_str()).ok().map(|gtin| gtin.gtin14());
    let ids = refs::matching(tx.conn(), search.as_str(), barcode.as_deref()).await?;
    Ok(Some(ids))
}
