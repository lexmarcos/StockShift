//! Port for product photo files. The catalog owns it; the server picks the
//! adapter ([`crate::LocalPhotoStorage`] today). Files are addressed only by
//! [`StorageKey`]s the catalog generates, never by names or paths from a
//! request.

use std::fmt;
use std::future::Future;
use std::pin::Pin;

/// Random, unguessable file key: 32 bytes from the OS RNG as 64 lowercase
/// hex characters. The `product_photos.storage_key` CHECK accepts exactly
/// this shape, so a key read back from the database is safe as a file name.
///
/// ```
/// let key = catalog::StorageKey::generate().unwrap();
/// assert_eq!(key.as_str().len(), 64);
/// assert!(catalog::StorageKey::parse(key.as_str()).is_some());
/// assert!(catalog::StorageKey::parse("../etc/passwd").is_none());
/// ```
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct StorageKey(String);

impl StorageKey {
    pub fn generate() -> Result<Self, StorageError> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| StorageError(format!("os rng: {error}")))?;
        Ok(Self(bytes.iter().map(|b| format!("{b:02x}")).collect()))
    }

    /// `None` unless `raw` is exactly 64 lowercase hex characters.
    pub fn parse(raw: &str) -> Option<Self> {
        let valid = raw.len() == 64 && raw.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        valid.then(|| Self(raw.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for StorageKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "StorageKey({})", self.0)
    }
}

/// A storage failure. Its text goes to the log, never to the client.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("photo storage: {0}")]
pub struct StorageError(pub String);

/// What every storage method returns: boxed so the port is object-safe
/// (`Arc<dyn PhotoStorage>` in the server state).
pub type StorageFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, StorageError>> + Send + 'a>>;

/// Where photo bytes live.
///
/// ```ignore
/// storage.put(&key, &bytes).await?;
/// let bytes = storage.get(&key).await?;
/// storage.delete(&key).await?;
/// ```
pub trait PhotoStorage: Send + Sync + fmt::Debug {
    /// Stores a new file; never overwrites an existing key.
    fn put<'a>(&'a self, key: &'a StorageKey, bytes: &'a [u8]) -> StorageFuture<'a, ()>;
    fn get<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, Vec<u8>>;
    /// Removes the file; a missing file is not an error (idempotent).
    fn delete<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, ()>;
}
