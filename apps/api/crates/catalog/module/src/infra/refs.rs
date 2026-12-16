//! Variant references for other modules (inventory): names, default price,
//! sort key, the variants a search text matches, and a product's variants.

use catalog_domain::label_sort_key;
use sqlx::PgConnection;
use uuid::Uuid;

use super::products::named;
use crate::app::error::Catalog;
use crate::app::refs::{ProductRef, ProductVariants, VariantFacts, VariantRef};
use crate::app::views::PhotoView;

/// The first photo (lowest position) of each visible product among `ids`
/// that has one, in no particular order.
pub(crate) async fn covers(
    conn: &mut PgConnection,
    ids: &[Uuid],
) -> Catalog<Vec<(Uuid, PhotoView)>> {
    let rows: Vec<(Uuid, Uuid, String, i32, i32)> = sqlx::query_as(
        "SELECT DISTINCT ON (product_id) product_id, id, content_type, width, height
         FROM product_photos WHERE product_id = ANY($1)
         ORDER BY product_id, position",
    )
    .bind(ids)
    .fetch_all(conn)
    .await?;
    let covers = rows.into_iter().map(|(product, id, kind, width, height)| {
        (product, PhotoView::new(id, kind, width, height))
    });
    Ok(covers.collect())
}

#[derive(sqlx::FromRow)]
struct FactsRow {
    id: Uuid,
    label: Option<String>,
    sale_price_cents: i64,
    product_id: Uuid,
    product_name: String,
    brand_id: Option<Uuid>,
    brand_name: Option<String>,
    name_key: String,
    /// The label folded like `name_key`; null without one.
    label_key: Option<String>,
}

/// Visible variants among `ids` (archived included), in no particular order.
pub(crate) async fn facts(conn: &mut PgConnection, ids: &[Uuid]) -> Catalog<Vec<VariantFacts>> {
    let rows: Vec<FactsRow> = sqlx::query_as(
        "SELECT v.id, v.label, v.sale_price_cents, p.id AS product_id, p.name AS product_name,
                b.id AS brand_id, b.name AS brand_name,
                p.name_key, catalog_fold(v.label) AS label_key
         FROM variants v
         JOIN products p ON p.tenant_id = v.tenant_id AND p.id = v.product_id
         LEFT JOIN brands b ON b.tenant_id = p.tenant_id AND b.id = p.brand_id
         WHERE v.id = ANY($1)",
    )
    .bind(ids)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(facts_from_row).collect())
}

/// Product name, then label by its numbers. U+001F sorts before any text, so
/// "Kaiak" and all its variations come before "Kaiak Aventura".
fn sort_key(name_key: &str, label_key: Option<&str>) -> String {
    let label = label_sort_key(label_key.unwrap_or_default());
    format!("{name_key}\u{1f}{label}")
}

fn facts_from_row(row: FactsRow) -> VariantFacts {
    let sort_key = sort_key(&row.name_key, row.label_key.as_deref());
    let product = ProductRef {
        id: row.product_id,
        name: row.product_name,
        brand: named(row.brand_id, row.brand_name),
    };
    VariantFacts {
        reference: VariantRef {
            id: row.id,
            label: row.label,
            product,
        },
        sale_price_cents: row.sale_price_cents,
        sort_key,
    }
}

/// Variants whose product name or own label contains `search` (case- and
/// accent-insensitive, `%`/`_` literal), or that carry `barcode` (GTIN-14).
/// Same matching as the product listing, per variant: a product-name match
/// brings all its variants, archived ones included (they may hold stock).
pub(crate) async fn matching(
    conn: &mut PgConnection,
    search: &str,
    barcode: Option<&str>,
) -> Catalog<Vec<Uuid>> {
    let rows: Vec<(Uuid,)> = sqlx::query_as(
        "SELECT v.id FROM variants v
         JOIN products p ON p.tenant_id = v.tenant_id AND p.id = v.product_id
         WHERE strpos(p.name_key, catalog_fold($1)) > 0
            OR strpos(catalog_fold(v.label), catalog_fold($1)) > 0
            OR EXISTS (SELECT 1 FROM variant_barcodes b
                       WHERE b.tenant_id = v.tenant_id AND b.variant_id = v.id AND b.gtin14 = $2)",
    )
    .bind(search)
    .bind(barcode)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// Visible products among `ids` with all their variants, in no particular
/// order. Every product has a variant (migration 0010), so the inner join
/// drops none.
pub(crate) async fn product_variants(
    conn: &mut PgConnection,
    ids: &[Uuid],
) -> Catalog<Vec<ProductVariants>> {
    let rows: Vec<(Uuid, Vec<Uuid>)> = sqlx::query_as(
        "SELECT p.id, array_agg(v.id ORDER BY v.id)
         FROM products p
         JOIN variants v ON v.tenant_id = p.tenant_id AND v.product_id = p.id
         WHERE p.id = ANY($1)
         GROUP BY p.id",
    )
    .bind(ids)
    .fetch_all(conn)
    .await?;
    let products = rows
        .into_iter()
        .map(|(product_id, variant_ids)| ProductVariants {
            product_id,
            variant_ids,
        });
    Ok(products.collect())
}
