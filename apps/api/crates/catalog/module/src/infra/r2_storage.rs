//! Photo files in a Cloudflare R2 bucket, through its S3-compatible API.
//!
//! `rusty-s3` signs each request (SigV4, region `auto`) as a presigned URL
//! valid for a minute; `reqwest` sends it. The signature lives in the URL's
//! query, so reqwest errors are logged `without_url()`. Photos are served
//! by the API (`GET /catalog/photos/{id}`, RLS), never by a public bucket.

use std::fmt;
use std::time::Duration;

use reqwest::{Method, StatusCode};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use url::Url;

use crate::storage::{PhotoStorage, StorageError, StorageFuture, StorageKey};
use platform::secret::SecretText;

/// A presigned URL is used at once; a minute absorbs clock skew.
const SIGNATURE_VALID_FOR: Duration = Duration::from_secs(60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// R2 ignores regions; SigV4 still needs one, and R2 documents `auto`.
pub const R2_REGION: &str = "auto";

/// Where the bucket is and the token that may write to it.
#[derive(Debug, Clone)]
pub struct R2Settings {
    /// `https://<account_id>.r2.cloudflarestorage.com` (a local fake in tests).
    pub endpoint: String,
    pub bucket: String,
    pub access_key_id: String,
    pub secret_access_key: SecretText,
}

impl R2Settings {
    /// The S3 endpoint of an R2 account.
    ///
    /// ```
    /// assert_eq!(catalog::R2Settings::endpoint_of("abc123"), "https://abc123.r2.cloudflarestorage.com");
    /// ```
    pub fn endpoint_of(account_id: &str) -> String {
        format!("https://{account_id}.r2.cloudflarestorage.com")
    }
}

#[derive(Clone)]
pub struct R2PhotoStorage {
    client: reqwest::Client,
    bucket: Bucket,
    credentials: Credentials,
}

impl fmt::Debug for R2PhotoStorage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("R2PhotoStorage")
            .field("bucket", &self.bucket.name())
            .field("endpoint", &self.bucket.base_url().as_str())
            .finish_non_exhaustive()
    }
}

impl R2PhotoStorage {
    /// Builds the client; nothing is contacted until the first request.
    ///
    /// ```ignore
    /// let storage = catalog::R2PhotoStorage::new(settings)?;
    /// ```
    pub fn new(settings: R2Settings) -> Result<Self, StorageError> {
        let endpoint = Url::parse(&settings.endpoint).map_err(|error| {
            StorageError(format!("R2 endpoint {:?}: {error}", settings.endpoint))
        })?;
        let bucket = Bucket::new(endpoint, UrlStyle::Path, settings.bucket, R2_REGION)
            .map_err(|error| StorageError(format!("R2 bucket: {error:?}")))?;
        let client = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|error| StorageError(format!("R2 http client: {error}")))?;
        let credentials = Credentials::new(
            settings.access_key_id,
            settings.secret_access_key.expose().to_owned(),
        );
        Ok(Self {
            client,
            bucket,
            credentials,
        })
    }

    async fn send(
        &self,
        method: Method,
        url: Url,
        body: Option<Vec<u8>>,
    ) -> Result<reqwest::Response, StorageError> {
        let mut request = self.client.request(method.clone(), url);
        if let Some(body) = body {
            request = request.body(body);
        }
        request
            .send()
            .await
            .map_err(|error| StorageError(format!("R2 {method}: {}", error.without_url())))
    }

    async fn put_object(&self, key: &StorageKey, bytes: &[u8]) -> Result<(), StorageError> {
        let url = self
            .bucket
            .put_object(Some(&self.credentials), key.as_str())
            .sign(SIGNATURE_VALID_FOR);
        let response = self.send(Method::PUT, url, Some(bytes.to_vec())).await?;
        expect_success("put", key, response.status())
    }

    async fn get_object(&self, key: &StorageKey) -> Result<Vec<u8>, StorageError> {
        let url = self
            .bucket
            .get_object(Some(&self.credentials), key.as_str())
            .sign(SIGNATURE_VALID_FOR);
        let response = self.send(Method::GET, url, None).await?;
        expect_success("get", key, response.status())?;
        let bytes = response.bytes().await.map_err(|error| {
            StorageError(format!("R2 get {}: {}", key.as_str(), error.without_url()))
        })?;
        Ok(bytes.to_vec())
    }

    async fn delete_object(&self, key: &StorageKey) -> Result<(), StorageError> {
        let url = self
            .bucket
            .delete_object(Some(&self.credentials), key.as_str())
            .sign(SIGNATURE_VALID_FOR);
        let response = self.send(Method::DELETE, url, None).await?;
        // S3 answers 204 for a missing key too; a 404 is just as done.
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(());
        }
        expect_success("delete", key, response.status())
    }
}

fn expect_success(action: &str, key: &StorageKey, status: StatusCode) -> Result<(), StorageError> {
    if status.is_success() {
        return Ok(());
    }
    Err(StorageError(format!(
        "R2 {action} {}: HTTP {status}, expected 2xx",
        key.as_str()
    )))
}

impl PhotoStorage for R2PhotoStorage {
    fn put<'a>(&'a self, key: &'a StorageKey, bytes: &'a [u8]) -> StorageFuture<'a, ()> {
        Box::pin(self.put_object(key, bytes))
    }

    fn get<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, Vec<u8>> {
        Box::pin(self.get_object(key))
    }

    fn delete<'a>(&'a self, key: &'a StorageKey) -> StorageFuture<'a, ()> {
        Box::pin(self.delete_object(key))
    }
}
