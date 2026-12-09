//! brands.

use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use super::exists;
use crate::app::error::Catalog;
use crate::app::views::BrandView;

pub(crate) async fn fetch(conn: &mut PgConnection, only: Option<Uuid>) -> Catalog<Vec<BrandView>> {
    let rows: Vec<(Uuid, String, i64)> = sqlx::query_as(
        "SELECT b.id, b.name, (SELECT count(*) FROM products p WHERE p.brand_id = b.id)
         FROM brands b WHERE $1::uuid IS NULL OR b.id = $1
         ORDER BY lower(b.name), b.name, b.id",
    )
    .bind(only)
    .fetch_all(conn)
    .await?;
    let brands = rows.into_iter().map(|(id, name, product_count)| BrandView {
        id,
        name,
        product_count,
    });
    Ok(brands.collect())
}

pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    id: Uuid,
    name: &str,
) -> Catalog<()> {
    sqlx::query("INSERT INTO brands (id, tenant_id, name) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(tenant_id.as_uuid())
        .bind(name)
        .execute(conn)
        .await?;
    Ok(())
}

/// Inserts the names no brand has yet (ignoring case). Concurrent callers
/// can't create duplicates: the unique index decides, the loser skips.
pub(crate) async fn insert_missing(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    names: &[&str],
) -> Catalog<()> {
    let ids: Vec<Uuid> = names.iter().map(|_| Uuid::now_v7()).collect();
    sqlx::query(
        "INSERT INTO brands (id, tenant_id, name)
         SELECT id, $1, name FROM unnest($2::uuid[], $3::text[]) AS s(id, name)
         ON CONFLICT DO NOTHING",
    )
    .bind(tenant_id.as_uuid())
    .bind(&ids)
    .bind(names)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) async fn rename(conn: &mut PgConnection, id: Uuid, name: &str) -> Catalog<bool> {
    let done = sqlx::query("UPDATE brands SET name = $2 WHERE id = $1")
        .bind(id)
        .bind(name)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn is_visible(conn: &mut PgConnection, id: Uuid) -> Catalog<bool> {
    exists(
        conn,
        "SELECT EXISTS (SELECT 1 FROM brands WHERE id = $1)",
        id,
    )
    .await
}
