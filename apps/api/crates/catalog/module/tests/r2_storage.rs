//! `R2PhotoStorage` against a fake S3 endpoint on a local port (axum, in
//! process): put, get and delete round-trip, every request carries a SigV4
//! signature for the token and region `auto`, and failures become
//! `StorageError`s without the presigned URL. No real R2 here.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Query, RawQuery, State};
use axum::http::{Method, StatusCode, Uri};
use axum::routing::any;
use catalog::{PhotoStorage, R2PhotoStorage, R2Settings, SecretText, StorageKey};

const BUCKET: &str = "stockshift-photos";
const ACCESS_KEY: &str = "r2-access-key-id";
const SECRET: &str = "r2-secret-access-key";

/// Method, path and query of one request the fake received.
type SeenRequest = (Method, String, HashMap<String, String>);

/// Named fake of an S3 bucket: objects in memory, every request's method,
/// path and query recorded, and a switch that answers 500 like an outage.
#[derive(Default)]
struct FakeS3 {
    objects: Mutex<HashMap<String, Vec<u8>>>,
    requests: Mutex<Vec<SeenRequest>>,
    raw_queries: Mutex<Vec<String>>,
    failing: AtomicBool,
}

async fn handle(
    State(s3): State<Arc<FakeS3>>,
    method: Method,
    uri: Uri,
    Query(query): Query<HashMap<String, String>>,
    RawQuery(raw): RawQuery,
    body: Bytes,
) -> (StatusCode, Vec<u8>) {
    let path = uri.path().to_owned();
    s3.requests
        .lock()
        .unwrap()
        .push((method.clone(), path.clone(), query));
    s3.raw_queries.lock().unwrap().push(raw.unwrap_or_default());
    if s3.failing.load(Ordering::SeqCst) {
        return (StatusCode::INTERNAL_SERVER_ERROR, b"<Error/>".to_vec());
    }
    let mut objects = s3.objects.lock().unwrap();
    match method {
        Method::PUT => {
            objects.insert(path, body.to_vec());
            (StatusCode::OK, Vec::new())
        }
        Method::GET => match objects.get(&path) {
            Some(bytes) => (StatusCode::OK, bytes.clone()),
            None => (
                StatusCode::NOT_FOUND,
                b"<Error><Code>NoSuchKey</Code></Error>".to_vec(),
            ),
        },
        Method::DELETE => {
            objects.remove(&path);
            (StatusCode::NO_CONTENT, Vec::new())
        }
        _ => (StatusCode::METHOD_NOT_ALLOWED, Vec::new()),
    }
}

async fn fake_r2() -> (Arc<FakeS3>, R2PhotoStorage) {
    let s3 = Arc::new(FakeS3::default());
    let app = Router::new().fallback(any(handle)).with_state(s3.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let storage = R2PhotoStorage::new(R2Settings {
        endpoint,
        bucket: BUCKET.into(),
        access_key_id: ACCESS_KEY.into(),
        secret_access_key: SecretText::new(SECRET.into()),
    })
    .unwrap();
    (s3, storage)
}

fn object_path(key: &StorageKey) -> String {
    format!("/{BUCKET}/{}", key.as_str())
}

#[tokio::test]
async fn put_get_and_delete_round_trip_through_the_bucket() {
    let (s3, storage) = fake_r2().await;
    let key = StorageKey::generate().unwrap();

    storage.put(&key, b"jpeg bytes").await.unwrap();
    assert_eq!(
        s3.objects.lock().unwrap()[&object_path(&key)],
        b"jpeg bytes"
    );
    assert_eq!(storage.get(&key).await.unwrap(), b"jpeg bytes");
    storage.delete(&key).await.unwrap();

    assert!(s3.objects.lock().unwrap().is_empty());
    let methods: Vec<Method> = s3
        .requests
        .lock()
        .unwrap()
        .iter()
        .map(|r| r.0.clone())
        .collect();
    assert_eq!(methods, [Method::PUT, Method::GET, Method::DELETE]);
}

/// SigV4 presigned query: the credential names the token and the `auto`
/// region, and a signature is present. The secret itself never travels.
#[tokio::test]
async fn every_request_is_signed_for_the_token_in_region_auto() {
    let (s3, storage) = fake_r2().await;
    let key = StorageKey::generate().unwrap();

    storage.put(&key, b"x").await.unwrap();
    storage.get(&key).await.unwrap();

    for (method, path, query) in s3.requests.lock().unwrap().iter() {
        assert_eq!(path, &object_path(&key), "{method}");
        assert_eq!(query["X-Amz-Algorithm"], "AWS4-HMAC-SHA256");
        let credential = &query["X-Amz-Credential"];
        assert!(
            credential.starts_with(&format!("{ACCESS_KEY}/")),
            "{credential}"
        );
        assert!(
            credential.ends_with("/auto/s3/aws4_request"),
            "{credential}"
        );
        assert_eq!(
            query["X-Amz-Signature"].len(),
            64,
            "{method}: hex SHA-256 signature"
        );
    }
    let raw = s3.raw_queries.lock().unwrap().join("&");
    assert!(!raw.contains(SECRET));
}

#[tokio::test]
async fn deleting_a_missing_object_is_not_an_error() {
    let (_s3, storage) = fake_r2().await;

    storage
        .delete(&StorageKey::generate().unwrap())
        .await
        .unwrap();
}

#[tokio::test]
async fn a_missing_object_is_an_error_naming_the_key_and_status() {
    let (_s3, storage) = fake_r2().await;
    let key = StorageKey::generate().unwrap();

    let error = storage.get(&key).await.unwrap_err().to_string();

    assert!(
        error.contains(key.as_str()) && error.contains("404"),
        "{error}"
    );
}

/// An outage is a StorageError (→ 500, logged), never a panic, and the log
/// line carries no presigned URL (it would hold a valid signature).
#[tokio::test]
async fn a_failing_bucket_maps_to_a_storage_error_without_the_signed_url() {
    let (s3, storage) = fake_r2().await;
    s3.failing.store(true, Ordering::SeqCst);
    let key = StorageKey::generate().unwrap();

    let error = storage.put(&key, b"x").await.unwrap_err().to_string();

    assert!(error.contains("500"), "{error}");
    assert!(!error.contains("X-Amz-Signature"), "{error}");
    assert!(!format!("{storage:?}").contains(SECRET));
}

#[tokio::test]
async fn an_unreachable_endpoint_is_an_error_without_the_signed_url() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let storage = R2PhotoStorage::new(R2Settings {
        endpoint,
        bucket: BUCKET.into(),
        access_key_id: ACCESS_KEY.into(),
        secret_access_key: SecretText::new(SECRET.into()),
    })
    .unwrap();

    let error = storage
        .get(&StorageKey::generate().unwrap())
        .await
        .unwrap_err()
        .to_string();

    assert!(error.starts_with("photo storage: R2 GET"), "{error}");
    assert!(!error.contains("X-Amz"), "{error}");
}
