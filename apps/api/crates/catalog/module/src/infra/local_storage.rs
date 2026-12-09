//! Photo files on the local filesystem, one file per key in `MEDIA_DIR`.

use std::io::ErrorKind;
use std::path::PathBuf;

use crate::storage::{PhotoStorage, StorageError, StorageFuture, StorageKey};

/// Writes go to a temporary name first and are renamed into place, so a
/// crash mid-write never leaves a truncated file under a real key.
#[derive(Debug, Clone)]
pub struct LocalPhotoStorage {
    dir: PathBuf,
}

impl LocalPhotoStorage {
    /// Uses `dir`, creating it if needed. Blocking: call it at startup.
    ///
    /// ```ignore
    /// let storage = catalog::LocalPhotoStorage::open("var/media".into())?;
    /// ```
    pub fn open(dir: PathBuf) -> Result<Self, StorageError> {
        std::fs::create_dir_all(&dir).map_err(|error| io_error("create", &dir, &error))?;
        Ok(Self { dir })
    }

    fn path(&self, key: &StorageKey) -> PathBuf {
        self.dir.join(key.as_str())
    }

    async fn write_new(&self, key: &StorageKey, bytes: &[u8]) -> Result<(), StorageError> {
        let target = self.path(key);
        if tokio::fs::try_exists(&target).await.unwrap_or(true) {
            return Err(StorageError(format!(
                "refusing to overwrite {}",
                target.display()
            )));
        }
        let partial = self.dir.join(format!(".partial-{}", key.as_str()));
        tokio::fs::write(&partial, bytes)
            .await
            .map_err(|error| io_error("write", &partial, &error))?;
        tokio::fs::rename(&partial, &target)
            .await
            .map_err(|error| io_error("rename", &target, &error))
    }

    async fn remove(&self, key: &StorageKey) -> Result<(), StorageError> {
        let path = self.path(key);
        match tokio::fs::remove_file(&path).await {
            Err(error) if error.kind() != ErrorKind::NotFound => {
                Err(io_error("delete", &path, &error))
            }
            _ => Ok(()),
        }
    }
}

fn io_error(action: &str, path: &std::path::Path, error: &std::io::Error) -> StorageError {
    StorageError(format!("{action} {}: {error}", path.display()))
}

impl PhotoStorage for LocalPhotoStorage {
    fn put<'a>(&'a self, key: &'a StorageKey, bytes: &'a [u8]) -> StorageFuture<'a, ()> {
        Box::pin(self.write_new(key, bytes))
    }

    fn get<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, Vec<u8>> {
        Box::pin(async move {
            let path = self.path(key);
            tokio::fs::read(&path)
                .await
                .map_err(|error| io_error("read", &path, &error))
        })
    }

    fn delete<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, ()> {
        Box::pin(self.remove(key))
    }
}
