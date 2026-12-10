//! Use cases. Writes take an `Authorized<CatalogManage>` proof; reads take
//! the caller's `AuthContext` (any session). HTTP lives in `http`.

pub(crate) mod brands;
pub(crate) mod categories;
pub(crate) mod error;
pub(crate) mod photo_readings;
pub(crate) mod photos;
pub(crate) mod products;
pub(crate) mod reading_check;
pub(crate) mod refs;
pub(crate) mod search;
pub(crate) mod tags;
pub(crate) mod variants;
pub(crate) mod views;

use std::fmt;
use std::sync::Arc;

use platform::auth::extract::Authorized;
use platform::auth::permission::require::CatalogManage;
use platform::db::{Database, TenantTx};

use uuid::Uuid;

use self::error::{Catalog, CatalogError};
use crate::infra::{Deletion, delete_unused};
use crate::reading::ProductPhotoReader;
use crate::storage::PhotoStorage;

/// Proof that the caller holds `catalog.manage`.
pub(crate) type ManageProof = Authorized<CatalogManage>;

/// What the catalog use cases need. Built once in the server's `AppState`.
#[derive(Clone)]
pub struct CatalogDeps {
    pub db: Database,
    pub photos: Arc<dyn PhotoStorage>,
    /// `None` when no model is configured: readings answer 503.
    pub photo_reader: Option<Arc<dyn ProductPhotoReader>>,
}

impl fmt::Debug for CatalogDeps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CatalogDeps").finish_non_exhaustive()
    }
}

/// Opens a transaction as the proof's caller.
async fn write_tx(deps: &CatalogDeps, proof: &ManageProof) -> Catalog<TenantTx> {
    Ok(TenantTx::begin(&deps.db, proof.context()).await?)
}

/// Deletes an unused brand, category or tag and commits: 404 when it isn't
/// visible, 409 with `hint` when something still uses it.
async fn delete_and_commit(
    mut tx: TenantTx,
    sql: &'static str,
    resource: &'static str,
    id: Uuid,
    hint: &'static str,
) -> Catalog<()> {
    match delete_unused(tx.conn(), sql, id).await? {
        Deletion::Deleted => Ok(tx.commit().await?),
        Deletion::Missing => Err(CatalogError::not_found(resource, id)),
        Deletion::InUse => Err(CatalogError::InUse { resource, id, hint }),
    }
}
