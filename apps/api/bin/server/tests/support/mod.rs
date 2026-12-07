//! Shared setup for the HTTP tests: the real router with test-speed hashing.

#![allow(dead_code, reason = "each test binary uses a different subset")]
#![allow(
    clippy::unwrap_used,
    reason = "test helpers: a failed request must fail the test"
)]

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{HeaderMap, Request, StatusCode, header};
use platform::auth::cookie::SessionCookie;
use platform::auth::password::{HashCost, PasswordHasher};
use platform::client_ip::ClientIpSource;
use platform::db::Database;
use platform::http::AllowedOrigins;
use serde_json::Value;
use sqlx::PgPool;
use stockshift_server::app::{AppState, HttpSecurity, router};
use tower::ServiceExt;

pub const WEB_ORIGIN: &str = "https://app.stockshift.test";
pub const CLIENT_IP: [u8; 4] = [203, 0, 113, 7];

pub fn test_state(pool: PgPool, client_ip: ClientIpSource) -> AppState {
    let hasher = PasswordHasher::new(HashCost::FAST_FOR_TESTS, 4, Duration::from_secs(5))
        .unwrap_or_else(|error| unreachable!("fast hasher: {error}"));
    let http = HttpSecurity {
        session_cookie: SessionCookie::secure(),
        allowed_origins: AllowedOrigins::new([WEB_ORIGIN.to_owned()]),
        client_ip,
    };
    AppState::new(Database::from_pool(pool), hasher, http)
}

/// The full router, as if every request came from `peer`.
pub fn app_from(pool: PgPool, peer: IpAddr, client_ip: ClientIpSource) -> Router {
    router(test_state(pool, client_ip)).layer(MockConnectInfo(SocketAddr::new(peer, 40_000)))
}

pub fn app(pool: PgPool) -> Router {
    app_from(pool, IpAddr::from(CLIENT_IP), ClientIpSource::Peer)
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: String,
}

impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }

    /// `stockshift_session=<token>` from Set-Cookie, ready for a Cookie header.
    pub fn session_cookie(&self) -> String {
        let set_cookie = self
            .headers
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap();
        set_cookie.split(';').next().unwrap().to_owned()
    }
}

pub async fn send(app: &Router, request: Request<Body>) -> Reply {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let body = String::from_utf8_lossy(&bytes).into_owned();
    Reply {
        status,
        headers,
        body,
    }
}

/// A browser-like write: JSON content type and our web origin.
pub fn post(path: &str) -> axum::http::request::Builder {
    Request::post(path)
        .header(header::ORIGIN, WEB_ORIGIN)
        .header(header::CONTENT_TYPE, "application/json")
}

pub async fn post_json(app: &Router, path: &str, body: Value) -> Reply {
    let request = post(path).body(Body::from(body.to_string())).unwrap();
    send(app, request).await
}
