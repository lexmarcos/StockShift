//! categories (two levels; the depth rule is a foreign key, migration 0010).

use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use super::exists;
use crate::app::error::{Catalog, CatalogError, is_foreign_key};

/// Refuses a parent that is itself a subcategory.
const PARENT_FK: &str = "categories_parent_is_top_level";

/// One category, flat: (id, name, parent_id, product_count).
pub(crate) type CategoryRow = (Uuid, String, Option<Uuid>, i64);

/// Every category of the company, sorted by name. A top-level category
/// counts its subcategories' products too.
pub(crate) async fn fetch_all(conn: &mut PgConnection) -> Catalog<Vec<CategoryRow>> {
    let rows = sqlx::query_as(
        "SELECT c.id, c.name, c.parent_id,
                (SELECT count(*) FROM products p
                 WHERE p.category_id = c.id
                    OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id))
         FROM categories c ORDER BY lower(c.name), c.name, c.id",
    )
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    id: Uuid,
    parent_id: Option<Uuid>,
    name: &str,
) -> Catalog<()> {
    let inserted = sqlx::query(
        "INSERT INTO categories (id, tenant_id, parent_id, name) VALUES ($1, $2, $3, $4)",
    )
    .bind(id)
    .bind(tenant_id.as_uuid())
    .bind(parent_id)
    .bind(name)
    .execute(conn)
    .await;
    match (inserted, parent_id) {
        (Ok(_), _) => Ok(()),
        (Err(error), Some(parent)) if is_foreign_key(&error, PARENT_FK) => {
            Err(CatalogError::ParentIsSubcategory(parent))
        }
        (Err(error), _) => Err(error.into()),
    }
}

/// Inserts the names that don't exist yet under `parent_id` (ignoring
/// case); the unique index makes concurrent calls safe.
pub(crate) async fn insert_missing(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    parent_id: Option<Uuid>,
    names: &[&str],
) -> Catalog<()> {
    let ids: Vec<Uuid> = names.iter().map(|_| Uuid::now_v7()).collect();
    sqlx::query(
        "INSERT INTO categories (id, tenant_id, parent_id, name)
         SELECT id, $1, $2, name FROM unnest($3::uuid[], $4::text[]) AS s(id, name)
         ON CONFLICT DO NOTHING",
    )
    .bind(tenant_id.as_uuid())
    .bind(parent_id)
    .bind(&ids)
    .bind(names)
    .execute(conn)
    .await?;
    Ok(())
}

/// The top-level category called `name` (ignoring case).
pub(crate) async fn top_level_named(conn: &mut PgConnection, name: &str) -> Catalog<Option<Uuid>> {
    let row: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM categories WHERE parent_id IS NULL AND lower(name) = lower($1)",
    )
    .bind(name)
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|(id,)| id))
}

pub(crate) async fn rename(conn: &mut PgConnection, id: Uuid, name: &str) -> Catalog<bool> {
    let done = sqlx::query("UPDATE categories SET name = $2 WHERE id = $1")
        .bind(id)
        .bind(name)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn is_visible(conn: &mut PgConnection, id: Uuid) -> Catalog<bool> {
    exists(
        conn,
        "SELECT EXISTS (SELECT 1 FROM categories WHERE id = $1)",
        id,
    )
    .await
}
