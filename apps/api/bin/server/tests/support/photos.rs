//! Photo uploads for the HTTP tests: tiny valid image headers, multipart
//! bodies, and a named in-memory fake of the storage port.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use ::catalog::{PhotoStorage, StorageError, StorageFuture, StorageKey};
use axum::Router;
use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Request, header};
use platform::client_ip::ClientIpSource;
use sqlx::PgPool;
use stockshift_server::app::{AppState, router};

use super::client::{Reply, send};
use super::{CLIENT_IP, WEB_ORIGIN, test_state};

/// Signature + IHDR of a `width`x`height` PNG: all the catalog reads.
pub fn png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    bytes
}

const BOUNDARY: &str = "stockshift-test-boundary";

/// `POST /catalog/products/{id}/photos` with `bytes` in field `field`.
pub async fn upload(
    app: &Router,
    cookie: &str,
    product_id: &str,
    field: &str,
    bytes: &[u8],
) -> Reply {
    let path = format!("/catalog/products/{product_id}/photos");
    upload_to(app, cookie, &path, field, bytes).await
}

/// `POST path` as multipart, with `bytes` in field `field`.
pub async fn upload_to(app: &Router, cookie: &str, path: &str, field: &str, bytes: &[u8]) -> Reply {
    let mut body = format!(
        "--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"photo.png\"\r\n\
         Content-Type: application/octet-stream\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
    let request = Request::post(path)
        .header(header::ORIGIN, WEB_ORIGIN)
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={BOUNDARY}"),
        )
        .header(header::COOKIE, cookie)
        .body(Body::from(body))
        .unwrap();
    send(app, request).await
}

/// Named fake of the storage port: files in memory, with switches that make
/// writes or deletes fail like a full or read-only disk.
#[derive(Debug, Default)]
pub struct MemoryPhotoStorage {
    pub files: Mutex<HashMap<String, Vec<u8>>>,
    pub fail_put: AtomicBool,
    pub fail_delete: AtomicBool,
}

impl MemoryPhotoStorage {
    pub fn file_count(&self) -> usize {
        self.files.lock().unwrap().len()
    }
}

fn refuse(what: &str) -> StorageError {
    StorageError(format!("{what} refused by the test"))
}

impl PhotoStorage for MemoryPhotoStorage {
    fn put<'a>(&'a self, key: &'a StorageKey, bytes: &'a [u8]) -> StorageFuture<'a, ()> {
        Box::pin(async move {
            if self.fail_put.load(Ordering::SeqCst) {
                return Err(refuse("put"));
            }
            self.files
                .lock()
                .unwrap()
                .insert(key.as_str().to_owned(), bytes.to_vec());
            Ok(())
        })
    }

    fn get<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, Vec<u8>> {
        Box::pin(async move {
            let files = self.files.lock().unwrap();
            files
                .get(key.as_str())
                .cloned()
                .ok_or_else(|| refuse("get of a missing file"))
        })
    }

    fn delete<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, ()> {
        Box::pin(async move {
            if self.fail_delete.load(Ordering::SeqCst) {
                return Err(refuse("delete"));
            }
            self.files.lock().unwrap().remove(key.as_str());
            Ok(())
        })
    }
}

/// The full router with `storage` as the photo storage.
pub fn app_with_storage(pool: PgPool, storage: Arc<MemoryPhotoStorage>) -> Router {
    let base = test_state(pool, ClientIpSource::Peer);
    let state = AppState::new(
        base.db.clone(),
        base.identity.hasher.clone(),
        base.http.clone(),
        storage,
    );
    let peer = SocketAddr::new(IpAddr::from(CLIENT_IP), 40_000);
    router(state).layer(MockConnectInfo(peer))
}
