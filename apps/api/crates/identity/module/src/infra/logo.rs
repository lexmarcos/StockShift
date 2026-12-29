//! company_logos, always inside a TenantTx (RLS: the caller's company's row
//! only): one row per company, bytes included.

use identity_domain::LogoFacts;
use kernel::TenantId;
use platform::db::DbError;
use sqlx::PgConnection;
use uuid::Uuid;

/// What describes the logo, without its bytes.
#[derive(Debug, Clone, PartialEq, Eq, sqlx::FromRow)]
pub(crate) struct StoredLogo {
    pub id: Uuid,
    pub content_type: String,
    pub width: i32,
    pub height: i32,
}

pub(crate) async fn stored(conn: &mut PgConnection) -> Result<Option<StoredLogo>, DbError> {
    let logo = sqlx::query_as("SELECT id, content_type, width, height FROM company_logos")
        .fetch_optional(conn)
        .await?;
    Ok(logo)
}

/// Stores the company's logo, replacing the one before.
pub(crate) async fn replace(
    conn: &mut PgConnection,
    tenant: TenantId,
    id: Uuid,
    facts: LogoFacts,
    bytes: &[u8],
) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO company_logos (tenant_id, id, content_type, width, height, bytes)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id) DO UPDATE SET id = EXCLUDED.id,
           content_type = EXCLUDED.content_type, width = EXCLUDED.width,
           height = EXCLUDED.height, bytes = EXCLUDED.bytes",
    )
    .bind(tenant.as_uuid())
    .bind(id)
    .bind(facts.format.content_type())
    .bind(i64::from(facts.width))
    .bind(i64::from(facts.height))
    .bind(bytes)
    .execute(conn)
    .await?;
    Ok(())
}

/// Removes the company's logo; nothing to remove is fine.
pub(crate) async fn remove(conn: &mut PgConnection) -> Result<(), DbError> {
    sqlx::query("DELETE FROM company_logos")
        .execute(conn)
        .await?;
    Ok(())
}

/// (content type, bytes) of logo `id`; `None` once another replaced it.
pub(crate) async fn file(
    conn: &mut PgConnection,
    id: Uuid,
) -> Result<Option<(String, Vec<u8>)>, DbError> {
    let row = sqlx::query_as("SELECT content_type, bytes FROM company_logos WHERE id = $1")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}
