//! The local-filesystem photo storage adapter against a real directory.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::path::PathBuf;

use catalog::{LocalPhotoStorage, PhotoStorage, StorageKey};

/// A fresh directory per test, outside the source tree.
fn scratch_dir() -> PathBuf {
    std::env::temp_dir().join(format!("stockshift-local-storage-{}", uuid::Uuid::now_v7()))
}

#[tokio::test]
async fn files_round_trip_and_deletes_remove_them() {
    let dir = scratch_dir();
    let storage = LocalPhotoStorage::open(dir.join("nested")).unwrap();
    let key = StorageKey::generate().unwrap();

    storage.put(&key, b"image bytes").await.unwrap();
    assert_eq!(storage.get(&key).await.unwrap(), b"image bytes");
    let file = dir.join("nested").join(key.as_str());
    assert!(file.exists());

    storage.delete(&key).await.unwrap();
    assert!(!file.exists(), "delete left the file behind");
    assert!(storage.get(&key).await.is_err());
    storage.delete(&key).await.unwrap(); // a missing file is not an error
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn an_existing_key_is_never_overwritten() {
    let dir = scratch_dir();
    let storage = LocalPhotoStorage::open(dir.clone()).unwrap();
    let key = StorageKey::generate().unwrap();

    storage.put(&key, b"first").await.unwrap();
    let second = storage.put(&key, b"second").await;

    assert!(second.is_err(), "a second put on one key must be refused");
    assert_eq!(storage.get(&key).await.unwrap(), b"first");
    let leftovers: Vec<_> = std::fs::read_dir(&dir).unwrap().collect();
    assert_eq!(leftovers.len(), 1, "no partial file left behind");
    std::fs::remove_dir_all(dir).unwrap();
}
