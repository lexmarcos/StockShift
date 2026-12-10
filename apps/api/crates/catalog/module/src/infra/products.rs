//! products.

use kernel::TenantId;
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::Catalog;
use crate::app::views::{CategoryRef, NamedRef};

/// Product fields as stored (already validated).
pub(crate) struct ProductFields<'a> {
    pub name: &'a str,
    pub description: Option<&'a str>,
    pub brand_id: Option<Uuid>,
    pub category_id: Option<Uuid>,
}

pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    id: Uuid,
    fields: &ProductFields<'_>,
) -> Catalog<()> {
    sqlx::query(
        "INSERT INTO products (id, tenant_id, name, description, brand_id, category_id)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(id)
    .bind(tenant_id.as_uuid())
    .bind(fields.name)
    .bind(fields.description)
    .bind(fields.brand_id)
    .bind(fields.category_id)
    .execute(conn)
    .await?;
    Ok(())
}

/// Changes to apply; `None` keeps the current value, `Some(None)` clears.
pub(crate) struct ProductChanges<'a> {
    pub name: Option<&'a str>,
    pub description: Option<Option<&'a str>>,
    pub brand_id: Option<Option<Uuid>>,
    pub category_id: Option<Option<Uuid>>,
}

/// One statement for every combination of changes. False when the product
/// isn't visible.
pub(crate) async fn update(
    conn: &mut PgConnection,
    id: Uuid,
    changes: &ProductChanges<'_>,
) -> Catalog<bool> {
    let done = sqlx::query(
        "UPDATE products SET
           name = coalesce($2, name),
           description = CASE WHEN $3 THEN $4 ELSE description END,
           brand_id = CASE WHEN $5 THEN $6 ELSE brand_id END,
           category_id = CASE WHEN $7 THEN $8 ELSE category_id END
         WHERE id = $1",
    )
    .bind(id)
    .bind(changes.name)
    .bind(changes.description.is_some())
    .bind(changes.description.flatten())
    .bind(changes.brand_id.is_some())
    .bind(changes.brand_id.flatten())
    .bind(changes.category_id.is_some())
    .bind(changes.category_id.flatten())
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub(crate) async fn set_archived(
    conn: &mut PgConnection,
    id: Uuid,
    archived: bool,
) -> Catalog<bool> {
    let done = sqlx::query("UPDATE products SET archived = $2 WHERE id = $1")
        .bind(id)
        .bind(archived)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// Locks the product row for the rest of the transaction (and bumps
/// `updated_at`): serializes writes to its variants and photos. False when
/// the product isn't visible.
pub(crate) async fn lock(conn: &mut PgConnection, id: Uuid) -> Catalog<bool> {
    let done = sqlx::query("UPDATE products SET updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// The product's own columns and references, without children.
pub(crate) struct ProductCore {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub brand: Option<NamedRef>,
    pub category: Option<CategoryRef>,
    pub archived: bool,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
}

type OptionalRef = (Option<Uuid>, Option<String>);
/// (product columns, (brand, category, parent category)).
type CoreRow = (
    (
        Uuid,
        String,
        Option<String>,
        bool,
        OffsetDateTime,
        OffsetDateTime,
    ),
    (OptionalRef, OptionalRef, OptionalRef),
);

pub(crate) async fn find_core(conn: &mut PgConnection, id: Uuid) -> Catalog<Option<ProductCore>> {
    let row: Option<FlatCoreRow> = sqlx::query_as(
        "SELECT p.id, p.name, p.description, p.archived, p.created_at, p.updated_at,
                b.id, b.name, c.id, c.name, cp.id, cp.name
         FROM products p
         LEFT JOIN brands b ON b.tenant_id = p.tenant_id AND b.id = p.brand_id
         LEFT JOIN categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id
         LEFT JOIN categories cp ON cp.tenant_id = c.tenant_id AND cp.id = c.parent_id
         WHERE p.id = $1",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|r| core_from_row(nest(r))))
}

/// sqlx decodes flat tuples only.
type FlatCoreRow = (
    Uuid,
    String,
    Option<String>,
    bool,
    OffsetDateTime,
    OffsetDateTime,
    Option<Uuid>,
    Option<String>,
    Option<Uuid>,
    Option<String>,
    Option<Uuid>,
    Option<String>,
);

fn nest(r: FlatCoreRow) -> CoreRow {
    (
        (r.0, r.1, r.2, r.3, r.4, r.5),
        ((r.6, r.7), (r.8, r.9), (r.10, r.11)),
    )
}

fn core_from_row(row: CoreRow) -> ProductCore {
    let (id, name, description, archived, created_at, updated_at) = row.0;
    let ((b_id, b_name), (c_id, c_name), (p_id, p_name)) = row.1;
    let category = category_ref(named(c_id, c_name), named(p_id, p_name));
    ProductCore {
        id,
        name,
        description,
        brand: named(b_id, b_name),
        category,
        archived,
        created_at,
        updated_at,
    }
}

/// A LEFT JOINed `{ id, name }`: present when both columns are.
pub(crate) fn named(id: Option<Uuid>, name: Option<String>) -> Option<NamedRef> {
    Some(NamedRef {
        id: id?,
        name: name?,
    })
}

/// A LEFT JOINed category with its LEFT JOINed parent (top-level: none).
pub(crate) fn category_ref(
    category: Option<NamedRef>,
    parent: Option<NamedRef>,
) -> Option<CategoryRef> {
    category.map(|c| CategoryRef {
        id: c.id,
        name: c.name,
        parent,
    })
}
