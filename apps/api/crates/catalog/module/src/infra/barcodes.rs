//! variant_barcodes: one barcode → one variant per company (primary key on
//! the GTIN-14 form, so every spelling of a code is the same barcode).

use catalog_domain::Gtin;
use kernel::TenantId;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::{Catalog, CatalogError};

/// Makes `codes` the variant's exact barcode set. A code another variant
/// holds is a 409 naming it and its product.
///
/// `ON CONFLICT DO NOTHING` instead of catching the unique violation: the
/// transaction stays usable to look up who holds the code, and a concurrent
/// insert of the same code is waited for, then seen as committed.
pub(crate) async fn replace(
    conn: &mut PgConnection,
    tenant_id: TenantId,
    variant_id: Uuid,
    codes: &[Gtin],
) -> Catalog<()> {
    let spellings: Vec<&str> = codes.iter().map(Gtin::as_str).collect();
    // A new spelling of a held code replaces the old one on this variant.
    sqlx::query("DELETE FROM variant_barcodes WHERE variant_id = $1 AND NOT (code = ANY($2))")
        .bind(variant_id)
        .bind(&spellings)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO variant_barcodes (tenant_id, code, variant_id)
         SELECT $1, code, $2 FROM unnest($3::text[]) AS code
         ON CONFLICT DO NOTHING",
    )
    .bind(tenant_id.as_uuid())
    .bind(variant_id)
    .bind(&spellings)
    .execute(&mut *conn)
    .await?;
    let keys: Vec<String> = codes.iter().map(Gtin::gtin14).collect();
    refuse_codes_held_elsewhere(conn, variant_id, &keys).await
}

async fn refuse_codes_held_elsewhere(
    conn: &mut PgConnection,
    variant_id: Uuid,
    gtin14s: &[String],
) -> Catalog<()> {
    let taken: Option<(String, Uuid, String)> = sqlx::query_as(
        "SELECT b.code, p.id, p.name FROM variant_barcodes b
         JOIN variants v ON v.tenant_id = b.tenant_id AND v.id = b.variant_id
         JOIN products p ON p.tenant_id = v.tenant_id AND p.id = v.product_id
         WHERE b.gtin14 = ANY($1) AND b.variant_id <> $2
         ORDER BY b.code LIMIT 1",
    )
    .bind(gtin14s)
    .bind(variant_id)
    .fetch_optional(conn)
    .await?;
    match taken {
        None => Ok(()),
        Some((code, product_id, product_name)) => Err(CatalogError::BarcodeTaken {
            code,
            product_id,
            product_name,
        }),
    }
}

/// (variant id, product id) holding `code` in the caller's company.
pub(crate) async fn holder(conn: &mut PgConnection, code: &Gtin) -> Catalog<Option<(Uuid, Uuid)>> {
    let row = sqlx::query_as(
        "SELECT v.id, v.product_id FROM variant_barcodes b
         JOIN variants v ON v.tenant_id = b.tenant_id AND v.id = b.variant_id
         WHERE b.gtin14 = $1",
    )
    .bind(code.gtin14())
    .fetch_optional(conn)
    .await?;
    Ok(row)
}
