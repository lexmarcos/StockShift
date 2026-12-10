//! Reading a product photo to prefill the new-product form. Nothing is
//! stored: the photo goes to the reader and is dropped; only the fact that
//! a reading happened is recorded, for the per-company limit.
//!
//! Order: the file is checked (413/415/422), then the reader must exist
//! (503), then the reading is claimed (429) and committed, then the
//! company's names are read in a short transaction. No transaction stays
//! open across the model call, which can take seconds.

use std::time::Duration;

use catalog_domain::{ImageFormat, PhotoFacts};
use platform::db::{Database, DbError, NoTenantTx};
use time::OffsetDateTime;

use super::error::{Catalog, CatalogError};
use super::photos::check_photo_size;
use super::reading_check::{PhotoReading, check_reading};
use super::{CatalogDeps, ManageProof, write_tx};
use crate::infra::photo_readings::{self, CompanyNames};
use crate::reading::PhotoReadingRequest;

/// Readings per company per [`PHOTO_READING_WINDOW`]. Each one is a paid
/// model call; 60 an hour is far above a reseller registering products.
pub const PHOTO_READINGS_PER_WINDOW: i32 = 60;
pub const PHOTO_READING_WINDOW: Duration = Duration::from_secs(60 * 60);
/// How long reading rows are kept before the server's pruning task deletes them.
pub const PHOTO_READING_RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

// Pruning must never delete rows the limit still counts.
const _: () = assert!(PHOTO_READING_RETENTION.as_secs() > PHOTO_READING_WINDOW.as_secs());

/// Reads `bytes` (a JPEG, PNG or WebP of at most 5 MiB) and returns the
/// checked suggestions.
pub(crate) async fn read_photo(
    deps: &CatalogDeps,
    proof: &ManageProof,
    bytes: Vec<u8>,
) -> Catalog<PhotoReading> {
    let format = sniff(&bytes)?;
    let reader = deps
        .photo_reader
        .clone()
        .ok_or(CatalogError::ReadingNotConfigured)?;
    claim(deps, proof).await?;
    let names = company_names(deps, proof).await?;
    let request = PhotoReadingRequest {
        image: bytes,
        content_type: format.content_type(),
        brands: names.brands.iter().map(|(_, n)| n.clone()).collect(),
        categories: names.categories.iter().map(|(_, n)| n.clone()).collect(),
        tags: names.tags.iter().map(|(_, n)| n.clone()).collect(),
    };
    let reading = reader.read(&request).await?;
    Ok(check_reading(reading, &names))
}

/// Over 5 MiB → 413; not a JPEG/PNG/WebP → 415; a broken header → 422.
fn sniff(bytes: &[u8]) -> Catalog<ImageFormat> {
    check_photo_size(bytes)?;
    let format = ImageFormat::sniff(bytes).ok_or(CatalogError::UnsupportedPhoto)?;
    PhotoFacts::inspect(bytes)?;
    Ok(format)
}

async fn claim(deps: &CatalogDeps, proof: &ManageProof) -> Catalog<()> {
    let mut tx = write_tx(deps, proof).await?;
    let claimed =
        photo_readings::claim(tx.conn(), PHOTO_READING_WINDOW, PHOTO_READINGS_PER_WINDOW).await?;
    if !claimed {
        return Err(CatalogError::TooManyReadings);
    }
    tx.commit().await?;
    Ok(())
}

async fn company_names(deps: &CatalogDeps, proof: &ManageProof) -> Catalog<CompanyNames> {
    let mut tx = write_tx(deps, proof).await?;
    let names = photo_readings::company_names(tx.conn()).await?;
    tx.commit().await?;
    Ok(names)
}

/// Deletes every company's reading rows older than [`PHOTO_READING_RETENTION`]
/// before `now`. Run periodically by the server; returns how many went.
///
/// ```ignore
/// let deleted = catalog::prune_photo_readings(&db, clock.now()).await?;
/// ```
pub async fn prune_photo_readings(db: &Database, now: OffsetDateTime) -> Result<i64, DbError> {
    let mut tx = NoTenantTx::begin(db).await?;
    let deleted = photo_readings::prune(tx.conn(), now - PHOTO_READING_RETENTION).await?;
    tx.commit().await?;
    Ok(deleted)
}
