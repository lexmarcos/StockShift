//! Shared setup for the HTTP tests: the real router with test-speed hashing.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use axum::Router;
use axum::extract::connect_info::MockConnectInfo;
use platform::auth::cookie::SessionCookie;
use platform::auth::password::{HashCost, PasswordHasher};
use platform::client_ip::ClientIpSource;
use platform::db::Database;
use platform::http::AllowedOrigins;
use sqlx::PgPool;
use stockshift_server::app::{AppState, HttpSecurity, router};

/// HTTP helpers (requests, replies, signup/login/me) shared by the test binaries.
pub mod client;
/// Multi-member companies built through the management API.
pub mod team;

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
