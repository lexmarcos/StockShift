//! Product photos: up to 8 per product, first = cover.
//!
//! Database and storage can't share a transaction, so the order of steps
//! decides what a failure leaves behind. Both paths leave at worst an
//! orphan file (wasted disk, invisible), never a row pointing at a missing
//! file (a broken image):
//! - upload: write the file, then insert the row and commit; if that
//!   fails, the file is deleted (best effort, logged);
//! - delete: delete the row and commit, then delete the file; if that
//!   fails, it's logged and the request still succeeds.

use std::collections::BTreeSet;

use catalog_domain::{MAX_PHOTO_BYTES, PhotoFacts};
use platform::auth::AuthContext;
use platform::db::{DbError, TenantTx};
use uuid::Uuid;

use super::error::{Catalog, CatalogError};
use super::variants::lock_product;
use super::views::PhotoView;
use super::{CatalogDeps, ManageProof, write_tx};
use crate::infra::photos::{self, NewPhotoRow};
use crate::storage::StorageKey;

/// Stores an uploaded photo. The format comes from the bytes (JPEG, PNG or
/// WebP), never from the client's content type or file name.
pub(crate) async fn upload_photo(
    deps: &CatalogDeps,
    proof: &ManageProof,
    product_id: Uuid,
    bytes: &[u8],
) -> Catalog<PhotoView> {
    let facts = inspect(bytes)?;
    let mut tx = write_tx(deps, proof).await?;
    let position = free_slot(&mut tx, product_id).await?;
    let key = StorageKey::generate()?;
    deps.photos.put(&key, bytes).await?;
    let stored = StoredPhoto {
        product_id,
        key: &key,
        facts,
        byte_size: bytes.len(),
        position,
    };
    match record(tx, proof, &stored).await {
        Ok(view) => Ok(view),
        Err(error) => {
            discard_file(deps, &key).await;
            Err(error)
        }
    }
}

/// Over 5 MiB is a 413 (the client should shrink it), anything else wrong a 422.
fn inspect(bytes: &[u8]) -> Catalog<PhotoFacts> {
    check_photo_size(bytes)?;
    Ok(PhotoFacts::inspect(bytes)?)
}

/// Over 5 MiB → 413, for uploads and readings alike.
pub(crate) fn check_photo_size(bytes: &[u8]) -> Catalog<()> {
    if bytes.len() > MAX_PHOTO_BYTES {
        return Err(CatalogError::FileTooLarge(format!(
            "expected at most {MAX_PHOTO_BYTES} bytes (5 MB), got {}",
            bytes.len()
        )));
    }
    Ok(())
}

/// Locks the product (serializing uploads to it) and picks its lowest free
/// position, or 409 when all 8 are taken.
async fn free_slot(tx: &mut TenantTx, product_id: Uuid) -> Catalog<i16> {
    lock_product(tx.conn(), product_id).await?;
    let slot = photos::free_position(tx.conn(), product_id).await?;
    slot.ok_or(CatalogError::TooManyPhotos)
}

struct StoredPhoto<'a> {
    product_id: Uuid,
    key: &'a StorageKey,
    facts: PhotoFacts,
    byte_size: usize,
    position: i16,
}

async fn record(
    mut tx: TenantTx,
    proof: &ManageProof,
    photo: &StoredPhoto<'_>,
) -> Catalog<PhotoView> {
    let row = NewPhotoRow {
        id: Uuid::now_v7(),
        product_id: photo.product_id,
        storage_key: photo.key.as_str(),
        content_type: photo.facts.format.content_type(),
        width: to_i32(photo.facts.width)?,
        height: to_i32(photo.facts.height)?,
        byte_size: to_i32(photo.byte_size)?,
        position: photo.position,
    };
    photos::insert(tx.conn(), proof.context().tenant_id(), &row).await?;
    tx.commit().await?;
    Ok(PhotoView::new(
        row.id,
        row.content_type.to_owned(),
        row.width,
        row.height,
    ))
}

/// The domain caps every value far below i32::MAX; a failure here is a bug.
fn to_i32(value: impl TryInto<i32> + Copy + std::fmt::Display) -> Catalog<i32> {
    value
        .try_into()
        .map_err(|_| CatalogError::Db(DbError::Corrupt(format!("{value} does not fit in i32"))))
}

async fn discard_file(deps: &CatalogDeps, key: &StorageKey) {
    if let Err(error) = deps.photos.delete(key).await {
        tracing::warn!(%error, key = key.as_str(), "orphan photo file left after a failed upload");
    }
}

pub(crate) async fn delete_photo(deps: &CatalogDeps, proof: &ManageProof, id: Uuid) -> Catalog<()> {
    let mut tx = write_tx(deps, proof).await?;
    let key = photos::delete(tx.conn(), id)
        .await?
        .ok_or_else(|| CatalogError::not_found("photo", id))?;
    tx.commit().await?;
    let key = stored_key(&key)?;
    if let Err(error) = deps.photos.delete(&key).await {
        tracing::warn!(%error, key = key.as_str(), "orphan photo file left after deleting its row");
    }
    Ok(())
}

/// Sets the display order; `photo_ids` must list every photo of the product
/// exactly once (422 otherwise). Returns the photos in the new order.
pub(crate) async fn reorder_photos(
    deps: &CatalogDeps,
    proof: &ManageProof,
    product_id: Uuid,
    photo_ids: &[Uuid],
) -> Catalog<Vec<PhotoView>> {
    let mut tx = write_tx(deps, proof).await?;
    lock_product(tx.conn(), product_id).await?;
    let current = photos::ids_for_product(tx.conn(), product_id).await?;
    check_permutation(&current, photo_ids)?;
    photos::reorder(tx.conn(), product_id, photo_ids).await?;
    let ordered = photos::for_product(tx.conn(), product_id).await?;
    tx.commit().await?;
    Ok(ordered)
}

fn check_permutation(current: &[Uuid], requested: &[Uuid]) -> Catalog<()> {
    let wanted: BTreeSet<Uuid> = requested.iter().copied().collect();
    if wanted.len() != requested.len() {
        return Err(CatalogError::PhotoOrder("an id is listed twice".to_owned()));
    }
    let have: BTreeSet<Uuid> = current.iter().copied().collect();
    if let Some(unknown) = wanted.difference(&have).next() {
        return Err(CatalogError::PhotoOrder(format!(
            "{unknown} is not a photo of this product"
        )));
    }
    if let Some(missing) = have.difference(&wanted).next() {
        return Err(CatalogError::PhotoOrder(format!(
            "photo {missing} is missing"
        )));
    }
    Ok(())
}

/// A photo's bytes and content type, for the caller's company only.
pub(crate) struct PhotoFile {
    pub content_type: String,
    pub bytes: Vec<u8>,
}

pub(crate) async fn photo_file(
    deps: &CatalogDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Catalog<PhotoFile> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let (key, content_type) = photos::file_of(tx.conn(), id)
        .await?
        .ok_or_else(|| CatalogError::not_found("photo", id))?;
    tx.commit().await?;
    let bytes = deps.photos.get(&stored_key(&key)?).await?;
    Ok(PhotoFile {
        content_type,
        bytes,
    })
}

/// Keys come from the database, whose CHECK admits only the generated shape.
fn stored_key(raw: &str) -> Catalog<StorageKey> {
    StorageKey::parse(raw).ok_or_else(|| {
        CatalogError::Db(DbError::Corrupt(format!(
            "product_photos.storage_key {raw:?}, expected 64 hex characters"
        )))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn photo_order_must_be_a_permutation() {
        let (a, b) = (Uuid::now_v7(), Uuid::now_v7());
        assert!(check_permutation(&[a, b], &[b, a]).is_ok());
        assert!(check_permutation(&[a, b], &[a]).is_err());
        assert!(check_permutation(&[a, b], &[a, a]).is_err());
        assert!(check_permutation(&[a], &[a, b]).is_err());
    }
}
