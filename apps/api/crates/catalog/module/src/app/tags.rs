//! Tags ("características"): created implicitly by product writes, listed
//! for filtering, deletable only when no product uses them.

use platform::auth::AuthContext;
use platform::db::TenantTx;
use uuid::Uuid;

use super::error::Catalog;
use super::views::TagView;
use super::{CatalogDeps, ManageProof, delete_and_commit, write_tx};
use crate::infra::tags;

pub(crate) async fn list_tags(deps: &CatalogDeps, auth: &AuthContext) -> Catalog<Vec<TagView>> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let all = tags::fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(all)
}

pub(crate) async fn delete_tag(deps: &CatalogDeps, proof: &ManageProof, id: Uuid) -> Catalog<()> {
    let tx = write_tx(deps, proof).await?;
    let hint = "remove it from its products first";
    delete_and_commit(tx, "DELETE FROM tags WHERE id = $1", "tag", id, hint).await
}
