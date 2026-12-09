//! tags and product_tags.

use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::Catalog;
use crate::app::views::{NamedRef, TagView};

pub(crate) async fn fetch_all(conn: &mut PgConnection) -> Catalog<Vec<TagView>> {
    let rows: Vec<(Uuid, String, i64)> = sqlx::query_as(
        "SELECT t.id, t.name, (SELECT count(*) FROM product_tags pt WHERE pt.tag_id = t.id)
         FROM tags t ORDER BY lower(t.name), t.name, t.id",
    )
    .fetch_all(conn)
    .await?;
    let tags = rows.into_iter().map(|(id, name, product_count)| TagView {
        id,
        name,
        product_count,
    });
    Ok(tags.collect())
}

/// Ids of the tags called `names` (ignoring case), creating the missing
/// ones. Existing tags keep their spelling.
pub(crate) async fn ensure(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    names: &[&str],
) -> Catalog<Vec<Uuid>> {
    let ids: Vec<Uuid> = names.iter().map(|_| Uuid::now_v7()).collect();
    sqlx::query(
        "INSERT INTO tags (id, tenant_id, name)
         SELECT id, $1, name FROM unnest($2::uuid[], $3::text[]) AS s(id, name)
         ON CONFLICT DO NOTHING",
    )
    .bind(tenant_id.as_uuid())
    .bind(&ids)
    .bind(names)
    .execute(&mut *conn)
    .await?;
    let rows: Vec<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM tags WHERE lower(name) IN (SELECT lower(n) FROM unnest($1::text[]) AS n)",
    )
    .bind(names)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|(id,)| id).collect())
}

/// Makes `tag_ids` the product's exact tag set.
pub(crate) async fn replace_for_product(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    product_id: Uuid,
    tag_ids: &[Uuid],
) -> Catalog<()> {
    sqlx::query("DELETE FROM product_tags WHERE product_id = $1 AND NOT (tag_id = ANY($2))")
        .bind(product_id)
        .bind(tag_ids)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO product_tags (tenant_id, product_id, tag_id)
         SELECT $1, $2, tag FROM unnest($3::uuid[]) AS tag
         ON CONFLICT DO NOTHING",
    )
    .bind(tenant_id.as_uuid())
    .bind(product_id)
    .bind(tag_ids)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) async fn for_product(
    conn: &mut PgConnection,
    product_id: Uuid,
) -> Catalog<Vec<NamedRef>> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT t.id, t.name FROM product_tags pt
         JOIN tags t ON t.tenant_id = pt.tenant_id AND t.id = pt.tag_id
         WHERE pt.product_id = $1 ORDER BY lower(t.name), t.name, t.id",
    )
    .bind(product_id)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, name)| NamedRef { id, name })
        .collect())
}
