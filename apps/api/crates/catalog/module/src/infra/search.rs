//! Product listing: filters, search and keyset pagination in one statement.
//!
//! Sorted by `name_key` (lower + unaccent of the name, a generated column)
//! then id. The cursor is the last row's `(name_key, id)`, and the next page
//! starts strictly after it, so rows inserted meanwhile never shift a page:
//! they appear on a later page or not at all, never twice.
//!
//! Search matches the product name and active variant labels case- and
//! accent-insensitively (`strpos` on folded text: `%` and `_` in the input
//! are plain characters), and barcodes exactly, in any spelling (GTIN-14).

use platform::db::DbError;
use sqlx::PgConnection;
use uuid::Uuid;

use super::products::{category_ref, named};
use crate::app::error::{Catalog, CatalogError};
use crate::app::views::{PhotoView, ProductSummary};

pub(crate) struct SummaryFilter<'a> {
    pub search: Option<&'a str>,
    /// The whole name, ignoring case and accents (`name_key`), unlike `search`.
    pub exact_name: Option<&'a str>,
    pub brand_id: Option<Uuid>,
    /// A top-level category includes its subcategories.
    pub category_id: Option<Uuid>,
    /// Tag name, ignoring case.
    pub tag: Option<&'a str>,
    /// `None` = archived and active.
    pub archived: Option<bool>,
    pub only_id: Option<Uuid>,
    /// Keyset cursor: (name_key, id) of the previous page's last row.
    pub after: Option<(String, Uuid)>,
    pub limit: i64,
    /// GTIN-14 form of the search text when it is a valid barcode.
    pub barcode: Option<String>,
}

#[derive(sqlx::FromRow)]
struct SummaryRow {
    id: Uuid,
    name: String,
    name_key: String,
    archived: bool,
    brand_id: Option<Uuid>,
    brand_name: Option<String>,
    category_id: Option<Uuid>,
    category_name: Option<String>,
    category_parent_id: Option<Uuid>,
    category_parent_name: Option<String>,
    variant_count: i64,
    price_min: Option<i64>,
    price_max: Option<i64>,
    photo_id: Option<Uuid>,
    photo_type: Option<String>,
    photo_width: Option<i32>,
    photo_height: Option<i32>,
}

const SUMMARIES: &str = "
SELECT p.id, p.name, p.name_key, p.archived,
       b.id AS brand_id, b.name AS brand_name, c.id AS category_id, c.name AS category_name,
       cp.id AS category_parent_id, cp.name AS category_parent_name,
       v.variant_count, v.price_min, v.price_max,
       ph.id AS photo_id, ph.content_type AS photo_type,
       ph.width AS photo_width, ph.height AS photo_height
FROM products p
LEFT JOIN brands b ON b.tenant_id = p.tenant_id AND b.id = p.brand_id
LEFT JOIN categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id
LEFT JOIN categories cp ON cp.tenant_id = c.tenant_id AND cp.id = c.parent_id
CROSS JOIN LATERAL (
  SELECT count(*) AS variant_count, min(sale_price_cents) AS price_min,
         max(sale_price_cents) AS price_max
  FROM variants WHERE product_id = p.id AND NOT archived) v
LEFT JOIN LATERAL (
  SELECT id, content_type, width, height FROM product_photos
  WHERE product_id = p.id ORDER BY position LIMIT 1) ph ON true
WHERE ($1::boolean IS NULL OR p.archived = $1)
  AND ($2::uuid IS NULL OR p.brand_id = $2)
  AND ($3::uuid IS NULL OR p.category_id IN (
        SELECT id FROM categories WHERE id = $3 OR parent_id = $3))
  AND ($4::text IS NULL OR EXISTS (
        SELECT 1 FROM product_tags pt JOIN tags t ON t.tenant_id = pt.tenant_id AND t.id = pt.tag_id
        WHERE pt.product_id = p.id AND lower(t.name) = lower($4)))
  AND ($5::text IS NULL
       OR strpos(p.name_key, catalog_fold($5)) > 0
       OR EXISTS (SELECT 1 FROM variants sv WHERE sv.product_id = p.id AND NOT sv.archived
                  AND strpos(catalog_fold(sv.label), catalog_fold($5)) > 0)
       OR EXISTS (SELECT 1 FROM variant_barcodes sb
                  JOIN variants bv ON bv.tenant_id = sb.tenant_id AND bv.id = sb.variant_id
                  WHERE bv.product_id = p.id AND sb.gtin14 = $10))
  AND ($6::uuid IS NULL OR p.id = $6)
  AND ($7::text IS NULL OR (p.name_key, p.id) > ($7, $8::uuid))
  AND ($11::text IS NULL OR p.name_key = catalog_fold($11))
ORDER BY p.name_key, p.id
LIMIT $9";

/// Matching products with their sort key, in listing order.
pub(crate) async fn summaries(
    conn: &mut PgConnection,
    filter: &SummaryFilter<'_>,
) -> Catalog<Vec<(String, ProductSummary)>> {
    let (after_key, after_id) = filter.after.clone().unzip();
    let rows: Vec<SummaryRow> = sqlx::query_as(SUMMARIES)
        .bind(filter.archived)
        .bind(filter.brand_id)
        .bind(filter.category_id)
        .bind(filter.tag)
        .bind(filter.search)
        .bind(filter.only_id)
        .bind(after_key)
        .bind(after_id)
        .bind(filter.limit)
        .bind(&filter.barcode)
        .bind(filter.exact_name)
        .fetch_all(conn)
        .await?;
    rows.into_iter().map(summary_from_row).collect()
}

/// The LEFT JOINed first photo, when there is one.
fn cover(
    id: Option<Uuid>,
    content_type: Option<String>,
    width: Option<i32>,
    height: Option<i32>,
) -> Option<PhotoView> {
    Some(PhotoView::new(id?, content_type?, width?, height?))
}

/// Every product keeps an active variant (migration 0010), so min/max exist.
fn price_range(row: &SummaryRow) -> Catalog<(i64, i64)> {
    let (Some(min), Some(max)) = (row.price_min, row.price_max) else {
        let detail = format!("product {} has no active variant", row.id);
        return Err(CatalogError::Db(DbError::Corrupt(detail)));
    };
    Ok((min, max))
}

fn summary_from_row(row: SummaryRow) -> Catalog<(String, ProductSummary)> {
    let (price_min_cents, price_max_cents) = price_range(&row)?;
    let category = named(row.category_id, row.category_name);
    let parent = named(row.category_parent_id, row.category_parent_name);
    let summary = ProductSummary {
        id: row.id,
        name: row.name,
        brand: named(row.brand_id, row.brand_name),
        category: category_ref(category, parent),
        cover_photo: cover(
            row.photo_id,
            row.photo_type,
            row.photo_width,
            row.photo_height,
        ),
        variant_count: row.variant_count,
        price_min_cents,
        price_max_cents,
        archived: row.archived,
    };
    Ok((row.name_key, summary))
}
