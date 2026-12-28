//! Shared setup for the HTTP tests: the real router with test-speed hashing.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use ::catalog::{LocalPhotoStorage, PhotoStorage};
use axum::Router;
use axum::extract::connect_info::MockConnectInfo;
use platform::auth::cookie::SessionCookie;
use platform::auth::password::{HashCost, PasswordHasher};
use platform::client_ip::ClientIpSource;
use platform::db::Database;
use platform::http::AllowedOrigins;
use sqlx::PgPool;
use stockshift_server::app::{AppState, HttpSecurity, router};

/// Catalog companies and products built through the API.
pub mod catalog;
/// Card charges, their public return and payments made with them.
pub mod charges;
/// HTTP helpers (requests, replies, signup/login/me) shared by the test binaries.
pub mod client;
/// Fiado sales, customer payments, accounts and the late list through the API.
pub mod fiado;
/// Stores, entries and write-offs through the API; inventory fakes.
pub mod inventory;
/// Payment links through the API, and the named fake of InfinitePay.
pub mod links;
/// What the server logs while a request runs.
pub mod logs;
/// Transfers and counts through the API; one operator per store.
pub mod moves;
/// Old debts: what a customer owed on a paper card, recorded and voided.
pub mod old_debts;
/// Photo uploads and a named in-memory photo storage fake.
pub mod photos;
/// Reused idempotency keys: refusals, one change per property, races.
pub mod replays;
/// Reports through the API, and products and stock with chosen numbers.
pub mod reports;
/// Sales and customers through the API; lock-wait helpers for the races.
pub mod sales;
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
    AppState::new(
        Database::from_pool(pool),
        hasher,
        http,
        test_photo_storage(),
    )
}

/// Photo files go to the OS temp dir, never into the source tree. Keys are
/// random, so every test can share it.
pub fn test_photo_storage() -> Arc<dyn PhotoStorage> {
    let dir = std::env::temp_dir().join("stockshift-test-media");
    let storage = LocalPhotoStorage::open(dir).unwrap_or_else(|error| unreachable!("{error}"));
    Arc::new(storage)
}

/// The full router, as if every request came from `peer`.
pub fn app_from(pool: PgPool, peer: IpAddr, client_ip: ClientIpSource) -> Router {
    router(test_state(pool, client_ip)).layer(MockConnectInfo(SocketAddr::new(peer, 40_000)))
}

pub fn app(pool: PgPool) -> Router {
    app_from(pool, IpAddr::from(CLIENT_IP), ClientIpSource::Peer)
}
