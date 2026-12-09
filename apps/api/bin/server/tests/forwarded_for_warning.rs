//! With `TRUST_X_FORWARDED_FOR=true`, an unusable last `X-Forwarded-For`
//! entry falls back to the TCP peer and logs a warning (never the full
//! header, which may be huge). Log output is captured per request future.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::io;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderValue, StatusCode};
use platform::client_ip::ClientIpSource;
use serde_json::{Value, json};
use sqlx::PgPool;
use tracing::instrument::WithSubscriber;
use tracing_subscriber::fmt::MakeWriter;

mod support;

use support::client::{Reply, post, send};

const PROXY: [u8; 4] = [10, 0, 0, 1];

/// Log sink shared between the subscriber and the test.
#[derive(Clone, Default)]
struct CapturedLogs(Arc<Mutex<Vec<u8>>>);

impl io::Write for CapturedLogs {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for CapturedLogs {
    type Writer = Self;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

impl CapturedLogs {
    /// Warning lines, parsed.
    fn warnings(&self) -> Vec<Value> {
        let bytes = self.0.lock().unwrap().clone();
        String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .filter(|line| line["level"] == "WARN")
            .collect()
    }
}

/// A failed login sent through the proxy with these `X-Forwarded-For`
/// headers, logging into `logs`.
async fn login_through_proxy(app: &Router, headers: &[HeaderValue], logs: &CapturedLogs) -> Reply {
    let body = json!({ "email": "nobody@acme.test", "password": "wrong horse battery" });
    let mut request = post("/auth/login");
    for value in headers {
        request = request.header("x-forwarded-for", value.clone());
    }
    let request = request.body(Body::from(body.to_string())).unwrap();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .with_writer(logs.clone())
        .finish();
    send(app, request).with_subscriber(subscriber).await
}

/// IPs recorded for login attempts, oldest first.
async fn attempt_ips(pool: &PgPool) -> Vec<String> {
    let rows: Vec<(String,)> = sqlx::query_as("SELECT host(ip) FROM login_attempts ORDER BY id")
        .fetch_all(pool)
        .await
        .unwrap();
    rows.into_iter().map(|(ip,)| ip).collect()
}

fn app(pool: PgPool) -> Router {
    support::app_from(pool, IpAddr::from(PROXY), ClientIpSource::LastForwardedFor)
}

#[sqlx::test(migrations = "../../migrations")]
async fn an_invalid_entry_falls_back_to_the_peer_with_a_truncated_warning(pool: PgPool) {
    let app = app(pool.clone());
    let logs = CapturedLogs::default();
    let garbage = "x".repeat(10_000);
    let header = HeaderValue::from_str(&format!("198.51.100.9, {garbage}")).unwrap();

    let reply = login_through_proxy(&app, &[header], &logs).await;

    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.body);
    assert_eq!(attempt_ips(&pool).await, ["10.0.0.1"]);
    let warnings = logs.warnings();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    let fields = &warnings[0]["fields"];
    assert_eq!(fields["entry"], "x".repeat(64));
    assert_eq!(fields["entry_len"], 10_000);
    assert_eq!(fields["peer"], "10.0.0.1");
}

/// An unreadable last header (not visible ASCII) is invalid too: it must not
/// be skipped in favour of an earlier header the client wrote.
#[sqlx::test(migrations = "../../migrations")]
async fn an_unreadable_last_header_is_not_skipped(pool: PgPool) {
    let app = app(pool.clone());
    let logs = CapturedLogs::default();
    let headers = [
        HeaderValue::from_static("198.51.100.9"),
        HeaderValue::from_bytes(b"203.0.113.\xff").unwrap(),
    ];

    login_through_proxy(&app, &headers, &logs).await;

    assert_eq!(attempt_ips(&pool).await, ["10.0.0.1"]);
    assert_eq!(logs.warnings().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_valid_entry_is_used_without_a_warning(pool: PgPool) {
    let app = app(pool.clone());
    let logs = CapturedLogs::default();
    let header = HeaderValue::from_static("203.0.113.50, 198.51.100.9");

    login_through_proxy(&app, &[header], &logs).await;

    assert_eq!(attempt_ips(&pool).await, ["198.51.100.9"]);
    assert_eq!(logs.warnings(), Vec::<Value>::new());
}
