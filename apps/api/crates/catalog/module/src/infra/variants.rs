//! variants and their sale-price history (written by a trigger, migration 0010).

use catalog_domain::{VariantNetContent, label_sort_key};
use kernel::TenantId;
use platform::db::DbError;
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::{Catalog, CatalogError};
use crate::app::views::{PriceChangeView, UserRef, VariantView};

/// Variant fields as stored (already validated).
pub(crate) struct VariantFields<'a> {
    pub label: Option<&'a str>,
    pub net_content: Option<VariantNetContent>,
    pub sale_price_cents: i64,
}

pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    (id, product_id): (Uuid, Uuid),
    fields: &VariantFields<'_>,
) -> Catalog<()> {
    sqlx::query(
        "INSERT INTO variants (id, tenant_id, product_id, label,
                               net_content_tenths, net_content_unit, sale_price_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(tenant_id.as_uuid())
    .bind(product_id)
    .bind(fields.label)
    .bind(fields.net_content.map(VariantNetContent::tenths))
    .bind(fields.net_content.map(|c| c.unit().code()))
    .bind(fields.sale_price_cents)
    .execute(conn)
    .await?;
    Ok(())
}

/// Changes to apply; `None` keeps the current value, `Some(None)` clears.
pub(crate) struct VariantChanges<'a> {
    pub label: Option<Option<&'a str>>,
    pub net_content: Option<Option<VariantNetContent>>,
    pub sale_price_cents: Option<i64>,
}

pub(crate) async fn update(
    conn: &mut PgConnection,
    id: Uuid,
    changes: &VariantChanges<'_>,
) -> Catalog<()> {
    sqlx::query(
        "UPDATE variants SET
           label = CASE WHEN $2 THEN $3 ELSE label END,
           net_content_tenths = CASE WHEN $4 THEN $5 ELSE net_content_tenths END,
           net_content_unit = CASE WHEN $4 THEN $6 ELSE net_content_unit END,
           sale_price_cents = coalesce($7, sale_price_cents)
         WHERE id = $1",
    )
    .bind(id)
    .bind(changes.label.is_some())
    .bind(changes.label.flatten())
    .bind(changes.net_content.is_some())
    .bind(changes.net_content.flatten().map(VariantNetContent::tenths))
    .bind(changes.net_content.flatten().map(|c| c.unit().code()))
    .bind(changes.sale_price_cents)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) async fn set_archived(conn: &mut PgConnection, id: Uuid, archived: bool) -> Catalog<()> {
    sqlx::query("UPDATE variants SET archived = $2 WHERE id = $1")
        .bind(id)
        .bind(archived)
        .execute(conn)
        .await?;
    Ok(())
}

/// The product a visible variant belongs to.
pub(crate) async fn product_of(conn: &mut PgConnection, id: Uuid) -> Catalog<Option<Uuid>> {
    let row: Option<(Uuid,)> = sqlx::query_as("SELECT product_id FROM variants WHERE id = $1")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|(product_id,)| product_id))
}

type VariantRow = (
    Uuid,
    Uuid,
    Option<String>,
    Option<i32>,
    Option<String>,
    i64,
    bool,
    Vec<String>,
    Option<String>,
);

/// (product id, variant) for the given products, or for one variant
/// (`only`); active first, then unlabeled, then by label with its numbers
/// in order ("50 ml" before "100 ml", as in the stock listings' `sort_key`).
async fn fetch(
    conn: &mut PgConnection,
    product_ids: &[Uuid],
    only: Option<Uuid>,
) -> Catalog<Vec<(Uuid, VariantView)>> {
    let mut rows: Vec<VariantRow> = sqlx::query_as(
        "SELECT v.id, v.product_id, v.label, v.net_content_tenths, v.net_content_unit,
                v.sale_price_cents, v.archived,
                coalesce(array_agg(b.code ORDER BY b.code) FILTER (WHERE b.code IS NOT NULL), '{}'),
                catalog_fold(v.label)
         FROM variants v
         LEFT JOIN variant_barcodes b ON b.tenant_id = v.tenant_id AND b.variant_id = v.id
         WHERE v.product_id = ANY($1) OR v.id = $2
         GROUP BY v.id",
    )
    .bind(product_ids)
    .bind(only)
    .fetch_all(conn)
    .await?;
    rows.sort_by_cached_key(listing_key);
    rows.into_iter().map(variant_from_row).collect()
}

/// Archived last; `None` (no label) before any label; the id settles ties.
fn listing_key(row: &VariantRow) -> (bool, Option<String>, Option<String>, Uuid) {
    let (id, _, label, _, _, _, archived, _, label_key) = row;
    let order = label_key.as_deref().map(label_sort_key);
    (*archived, order, label.clone(), *id)
}

fn variant_from_row(row: VariantRow) -> Catalog<(Uuid, VariantView)> {
    let (id, product_id, label, tenths, unit, sale_price_cents, archived, barcodes, _) = row;
    let net_content = VariantNetContent::from_stored(tenths, unit.as_deref())
        .map_err(|error| CatalogError::Db(DbError::Corrupt(format!("variant {id}: {error}"))))?;
    let view = VariantView {
        id,
        label,
        net_content: net_content.map(Into::into),
        sale_price_cents,
        barcodes,
        archived,
    };
    Ok((product_id, view))
}

pub(crate) async fn for_products(
    conn: &mut PgConnection,
    product_ids: &[Uuid],
) -> Catalog<Vec<(Uuid, VariantView)>> {
    fetch(conn, product_ids, None).await
}

pub(crate) async fn find(
    conn: &mut PgConnection,
    id: Uuid,
) -> Catalog<Option<(Uuid, VariantView)>> {
    Ok(fetch(conn, &[], Some(id)).await?.into_iter().next())
}

/// Newest first.
pub(crate) async fn prices(conn: &mut PgConnection, id: Uuid) -> Catalog<Vec<PriceChangeView>> {
    let rows: Vec<(i64, OffsetDateTime, Uuid, String)> = sqlx::query_as(
        "SELECT pc.sale_price_cents, pc.changed_at, u.id, u.display_name
         FROM variant_price_changes pc
         JOIN users u ON u.tenant_id = pc.tenant_id AND u.id = pc.changed_by
         WHERE pc.variant_id = $1 ORDER BY pc.changed_at DESC, pc.id DESC",
    )
    .bind(id)
    .fetch_all(conn)
    .await?;
    let changes = rows
        .into_iter()
        .map(|(cents, changed_at, id, display_name)| PriceChangeView {
            sale_price_cents: cents,
            changed_at,
            changed_by: UserRef { id, display_name },
        });
    Ok(changes.collect())
}
