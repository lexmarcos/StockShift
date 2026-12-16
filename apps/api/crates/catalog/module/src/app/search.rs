//! Product listing, search and barcode lookup (reads: any session).

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use catalog_domain::{Gtin, ProductName, SearchText};
use platform::auth::AuthContext;
use platform::db::TenantTx;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::CatalogDeps;
use super::error::{Catalog, CatalogError};
use super::variants::visible_variant;
use super::views::{BarcodeMatch, ProductPage, ProductSummary};
use crate::infra::barcodes;
use crate::infra::search::{self, SummaryFilter};

pub(crate) const DEFAULT_PAGE_SIZE: i64 = 30;
pub(crate) const MAX_PAGE_SIZE: i64 = 100;

pub(crate) struct ProductQuery {
    pub search: Option<String>,
    pub brand_id: Option<Uuid>,
    pub category_id: Option<Uuid>,
    pub tag: Option<String>,
    pub archived: bool,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

/// Opaque to clients: base64url of the last row's sort key and id.
#[derive(Serialize, Deserialize)]
struct Cursor {
    k: String,
    i: Uuid,
}

fn encode_cursor(name_key: String, id: Uuid) -> String {
    let json = serde_json::to_vec(&Cursor { k: name_key, i: id }).unwrap_or_default();
    URL_SAFE_NO_PAD.encode(json)
}

fn decode_cursor(raw: &str) -> Catalog<(String, Uuid)> {
    let bytes = URL_SAFE_NO_PAD
        .decode(raw)
        .map_err(|_| CatalogError::InvalidCursor)?;
    let cursor: Cursor = serde_json::from_slice(&bytes).map_err(|_| CatalogError::InvalidCursor)?;
    Ok((cursor.k, cursor.i))
}

fn page_size(limit: Option<i64>) -> Catalog<i64> {
    match limit {
        None => Ok(DEFAULT_PAGE_SIZE),
        Some(n) if (1..=MAX_PAGE_SIZE).contains(&n) => Ok(n),
        Some(n) => Err(CatalogError::InvalidLimit(n)),
    }
}

/// One page of products sorted by name (case- and accent-insensitive).
pub(crate) async fn list_products(
    deps: &CatalogDeps,
    auth: &AuthContext,
    query: ProductQuery,
) -> Catalog<ProductPage> {
    let limit = page_size(query.limit)?;
    let search = SearchText::parse_optional(query.search.as_deref())?;
    let filter = list_filter(&query, search.as_ref(), limit)?;
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let rows = search::summaries(tx.conn(), &filter).await?;
    tx.commit().await?;
    Ok(paginate(rows, limit))
}

fn list_filter<'a>(
    query: &'a ProductQuery,
    search: Option<&'a SearchText>,
    limit: i64,
) -> Catalog<SummaryFilter<'a>> {
    let tag = query
        .tag
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty());
    Ok(SummaryFilter {
        search: search.map(SearchText::as_str),
        exact_name: None,
        brand_id: query.brand_id,
        category_id: query.category_id,
        tag,
        archived: Some(query.archived),
        only_id: None,
        after: query.cursor.as_deref().map(decode_cursor).transpose()?,
        // One extra row tells whether another page exists.
        limit: limit + 1,
        barcode: search
            .and_then(|s| Gtin::parse(s.as_str()).ok())
            .map(|g| g.gtin14()),
    })
}

fn paginate(mut rows: Vec<(String, ProductSummary)>, limit: i64) -> ProductPage {
    let page_len = usize::try_from(limit).unwrap_or(usize::MAX);
    let has_more = rows.len() > page_len;
    rows.truncate(page_len);
    let next_cursor = match rows.last() {
        Some((key, summary)) if has_more => Some(encode_cursor(key.clone(), summary.id)),
        _ => None,
    };
    let items = rows.into_iter().map(|(_, summary)| summary).collect();
    ProductPage { items, next_cursor }
}

/// What a scanned barcode identifies in the caller's company, archived
/// products and variants included (the flags say so). A malformed code is
/// a 422; a valid one nobody holds, a 404.
pub(crate) async fn lookup_barcode(
    deps: &CatalogDeps,
    auth: &AuthContext,
    raw: &str,
) -> Catalog<BarcodeMatch> {
    let code = Gtin::parse(raw)?;
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let (variant_id, product_id) = barcodes::holder(tx.conn(), &code)
        .await?
        .ok_or_else(|| CatalogError::not_found("barcode", code.as_str()))?;
    let product = summary_of(&mut tx, product_id).await?;
    let variant = visible_variant(tx.conn(), variant_id).await?;
    tx.commit().await?;
    Ok(BarcodeMatch { product, variant })
}

/// The company's products called `name` (ignoring case and accents), active
/// first, archived ones included: the same name is allowed (two brands may
/// both have a "Sabonete"), so the form only tells her.
pub(crate) async fn products_named(
    deps: &CatalogDeps,
    auth: &AuthContext,
    name: &str,
) -> Catalog<Vec<ProductSummary>> {
    let name = ProductName::parse(name)?;
    let filter = SummaryFilter {
        exact_name: Some(name.as_str()),
        limit: MAX_PAGE_SIZE,
        ..ANY_PRODUCT
    };
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let rows = search::summaries(tx.conn(), &filter).await?;
    tx.commit().await?;
    let mut products: Vec<_> = rows.into_iter().map(|(_, summary)| summary).collect();
    products.sort_by_key(|product| product.archived);
    Ok(products)
}

/// No filter at all, archived included.
const ANY_PRODUCT: SummaryFilter<'static> = SummaryFilter {
    search: None,
    exact_name: None,
    brand_id: None,
    category_id: None,
    tag: None,
    archived: None,
    only_id: None,
    after: None,
    limit: 1,
    barcode: None,
};

async fn summary_of(tx: &mut TenantTx, id: Uuid) -> Catalog<ProductSummary> {
    let filter = SummaryFilter {
        only_id: Some(id),
        ..ANY_PRODUCT
    };
    let rows = search::summaries(tx.conn(), &filter).await?;
    let found = rows.into_iter().next().map(|(_, summary)| summary);
    found.ok_or_else(|| CatalogError::not_found("product", id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors_round_trip_and_garbage_is_rejected() {
        let id = Uuid::now_v7();
        let encoded = encode_cursor("perfume ônix".to_owned(), id);
        assert_eq!(
            decode_cursor(&encoded).unwrap(),
            ("perfume ônix".to_owned(), id)
        );
        assert!(decode_cursor("not a cursor").is_err());
        assert!(decode_cursor(&URL_SAFE_NO_PAD.encode(b"{}")).is_err());
    }

    #[test]
    fn page_size_defaults_to_30_and_caps_at_100() {
        assert_eq!(page_size(None).unwrap(), 30);
        assert_eq!(page_size(Some(100)).unwrap(), 100);
        assert!(page_size(Some(0)).is_err());
        assert!(page_size(Some(101)).is_err());
    }
}
