//! product_photos rows (the bytes live in the photo storage).

use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Catalog;
use crate::app::views::PhotoView;

/// In display order (position 0 = cover).
pub(crate) async fn for_product(
    conn: &mut PgConnection,
    product_id: Uuid,
) -> Catalog<Vec<PhotoView>> {
    let rows: Vec<(Uuid, String, i32, i32)> = sqlx::query_as(
        "SELECT id, content_type, width, height FROM product_photos
         WHERE product_id = $1 ORDER BY position",
    )
    .bind(product_id)
    .fetch_all(conn)
    .await?;
    let photos = rows
        .into_iter()
        .map(|(id, content_type, width, height)| PhotoView::new(id, content_type, width, height));
    Ok(photos.collect())
}

/// The lowest free slot (0..7), `None` when all 8 are taken.
pub(crate) async fn free_position(
    conn: &mut PgConnection,
    product_id: Uuid,
) -> Catalog<Option<i16>> {
    let (slot,): (Option<i16>,) = sqlx::query_as(
        "SELECT min(slot)::smallint FROM generate_series(0, 7) AS slot
         WHERE slot NOT IN (SELECT position FROM product_photos WHERE product_id = $1)",
    )
    .bind(product_id)
    .fetch_one(conn)
    .await?;
    Ok(slot)
}

pub(crate) struct NewPhotoRow<'a> {
    pub id: Uuid,
    pub product_id: Uuid,
    pub storage_key: &'a str,
    pub content_type: &'a str,
    pub width: i32,
    pub height: i32,
    pub byte_size: i32,
    pub position: i16,
}

pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    row: &NewPhotoRow<'_>,
) -> Catalog<()> {
    sqlx::query(
        "INSERT INTO product_photos
           (id, tenant_id, product_id, storage_key, content_type, width, height, byte_size, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(row.id)
    .bind(tenant_id.as_uuid())
    .bind(row.product_id)
    .bind(row.storage_key)
    .bind(row.content_type)
    .bind(row.width)
    .bind(row.height)
    .bind(row.byte_size)
    .bind(row.position)
    .execute(conn)
    .await?;
    Ok(())
}

/// Deletes the row and returns its storage key; `None` when not visible.
pub(crate) async fn delete(conn: &mut PgConnection, id: Uuid) -> Catalog<Option<String>> {
    let row: Option<(String,)> =
        sqlx::query_as("DELETE FROM product_photos WHERE id = $1 RETURNING storage_key")
            .bind(id)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(key,)| key))
}

/// Ids of the product's photos, in no particular order.
pub(crate) async fn ids_for_product(
    conn: &mut PgConnection,
    product_id: Uuid,
) -> Catalog<Vec<Uuid>> {
    let rows: Vec<(Uuid,)> = sqlx::query_as("SELECT id FROM product_photos WHERE product_id = $1")
        .bind(product_id)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// Positions follow `ordered_ids` (first = 0). One statement: the unique
/// position constraint is DEFERRABLE, so it's checked after every row moved.
pub(crate) async fn reorder(
    conn: &mut PgConnection,
    product_id: Uuid,
    ordered_ids: &[Uuid],
) -> Catalog<()> {
    sqlx::query(
        "UPDATE product_photos p SET position = (o.ord - 1)::smallint
         FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, ord)
         WHERE p.product_id = $1 AND p.id = o.id",
    )
    .bind(product_id)
    .bind(ordered_ids)
    .execute(conn)
    .await?;
    Ok(())
}

/// (storage key, content type) of a visible photo.
pub(crate) async fn file_of(
    conn: &mut PgConnection,
    id: Uuid,
) -> Catalog<Option<(String, String)>> {
    let row = sqlx::query_as("SELECT storage_key, content_type FROM product_photos WHERE id = $1")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}
