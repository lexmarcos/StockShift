//! Brands: per company, name unique ignoring case; deletable only when no
//! product (archived ones included) uses them.

use catalog_domain::CatalogName;
use platform::auth::AuthContext;
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::error::{Catalog, CatalogError};
use super::views::BrandView;
use super::{CatalogDeps, ManageProof, delete_and_commit, write_tx};
use crate::infra::brands;

/// Offered by "Adicionar marcas sugeridas" when a company has no brands.
pub(crate) const SUGGESTED_BRANDS: [&str; 4] = ["Avon", "Natura", "O Boticário", "Eudora"];

pub(crate) async fn list_brands(deps: &CatalogDeps, auth: &AuthContext) -> Catalog<Vec<BrandView>> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let all = brands::fetch(tx.conn(), None).await?;
    tx.commit().await?;
    Ok(all)
}

pub(crate) async fn create_brand(
    deps: &CatalogDeps,
    proof: &ManageProof,
    name: &str,
) -> Catalog<BrandView> {
    let name = CatalogName::parse("name", name)?;
    let mut tx = write_tx(deps, proof).await?;
    let id = Uuid::now_v7();
    brands::insert(tx.conn(), proof.context().tenant_id(), id, name.as_str()).await?;
    let brand = visible_brand(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(brand)
}

/// Adds the suggested brands the company doesn't have yet (idempotent) and
/// returns the full list.
pub(crate) async fn add_suggested_brands(
    deps: &CatalogDeps,
    proof: &ManageProof,
) -> Catalog<Vec<BrandView>> {
    let mut tx = write_tx(deps, proof).await?;
    let tenant_id = proof.context().tenant_id();
    brands::insert_missing(tx.conn(), tenant_id, &SUGGESTED_BRANDS).await?;
    let all = brands::fetch(tx.conn(), None).await?;
    tx.commit().await?;
    Ok(all)
}

pub(crate) async fn rename_brand(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
    name: &str,
) -> Catalog<BrandView> {
    let name = CatalogName::parse("name", name)?;
    let mut tx = write_tx(deps, proof).await?;
    if !brands::rename(tx.conn(), id, name.as_str()).await? {
        return Err(CatalogError::not_found("brand", id));
    }
    let brand = visible_brand(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(brand)
}

pub(crate) async fn delete_brand(deps: &CatalogDeps, proof: &ManageProof, id: Uuid) -> Catalog<()> {
    let tx = write_tx(deps, proof).await?;
    let hint = "move its products to another brand first";
    delete_and_commit(tx, "DELETE FROM brands WHERE id = $1", "brand", id, hint).await
}

pub(crate) async fn require_visible(conn: &mut PgConnection, id: Uuid) -> Catalog<()> {
    if brands::is_visible(conn, id).await? {
        return Ok(());
    }
    Err(CatalogError::not_found("brand", id))
}

async fn visible_brand(conn: &mut PgConnection, id: Uuid) -> Catalog<BrandView> {
    let found = brands::fetch(conn, Some(id)).await?.into_iter().next();
    found.ok_or_else(|| CatalogError::not_found("brand", id))
}
