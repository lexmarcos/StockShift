//! Signup rate limit per client IP, through the real router and Postgres.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{StatusCode, header};
use identity::{MAX_SIGNUPS_PER_IP, SIGNUP_WINDOW};
use platform::auth::password::{HashCost, PasswordHasher};
use platform::client_ip::ClientIpSource;
use serde_json::{Value, json};
use sqlx::PgPool;
use stockshift_server::app::{AppState, router};

mod support;

use support::client::{Reply, post, send};

fn signup_body(email: &str) -> Value {
    json!({
        "company_name": "Acme",
        "display_name": "Ana",
        "email": email,
        "password": "correct horse battery",
    })
}

/// Passes JSON parsing, fails domain validation (422): the cheapest attempt.
fn invalid_signup_body() -> Value {
    json!({
        "company_name": "Acme",
        "display_name": "   ",
        "email": "ana@acme.test",
        "password": "correct horse battery",
    })
}

async fn signup_from(app: &Router, forwarded_for: Option<&str>, body: Value) -> Reply {
    let mut request = post("/auth/signup");
    if let Some(ip) = forwarded_for {
        request = request.header("x-forwarded-for", ip);
    }
    send(app, request.body(Body::from(body.to_string())).unwrap()).await
}

/// Spends the whole limit with invalid signups and checks each was a 422.
async fn exhaust(app: &Router, forwarded_for: Option<&str>, already_used: i32) {
    for n in already_used..MAX_SIGNUPS_PER_IP {
        let reply = signup_from(app, forwarded_for, invalid_signup_body()).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "attempt {n}: {}",
            reply.body
        );
    }
}

fn assert_limited(reply: &Reply) {
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.body
    );
    assert_eq!(
        reply.headers.get(header::RETRY_AFTER).unwrap(),
        &SIGNUP_WINDOW.as_secs().to_string()
    );
    assert_eq!(
        reply.headers.get(header::CONTENT_TYPE).unwrap(),
        "application/problem+json"
    );
}

async fn user_count(pool: &PgPool) -> i64 {
    let (users,): (i64,) = sqlx::query_as("SELECT count(*) FROM users")
        .fetch_one(pool)
        .await
        .unwrap();
    users
}

/// Every attempt counts: created, duplicate email (409) and invalid (422).
#[sqlx::test(migrations = "../../migrations")]
async fn failed_signups_count_toward_the_ip_limit(pool: PgPool) {
    let app = support::app(pool.clone());
    let created = signup_from(&app, None, signup_body("ana@acme.test")).await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    let taken = signup_from(&app, None, signup_body("ana@acme.test")).await;
    assert_eq!(taken.status, StatusCode::CONFLICT, "{}", taken.body);
    exhaust(&app, None, 2).await;

    let limited = signup_from(&app, None, signup_body("bia@acme.test")).await;

    assert_limited(&limited);
    assert_eq!(
        user_count(&pool).await,
        1,
        "a limited signup created a user"
    );
    let neighbour = support::app_from(pool, IpAddr::from([203, 0, 113, 8]), ClientIpSource::Peer);
    let other_ip = signup_from(&neighbour, None, signup_body("bia@acme.test")).await;
    assert_eq!(other_ip.status, StatusCode::CREATED, "{}", other_ip.body);
}

/// With no hashing slot every signup that reaches argon2 answers 503. The
/// request after the limit answers 429, so the limit is checked before
/// hashing (and 503s count too).
#[sqlx::test(migrations = "../../migrations")]
async fn the_limit_is_checked_before_hashing(pool: PgPool) {
    let no_slots =
        PasswordHasher::new(HashCost::FAST_FOR_TESTS, 0, Duration::from_millis(10)).unwrap();
    let base = support::test_state(pool, ClientIpSource::Peer);
    let photos = base.catalog.photos.clone();
    let state = AppState::new(base.db.clone(), no_slots, base.http.clone(), photos);
    let peer = SocketAddr::from((support::CLIENT_IP, 1));
    let app = router(state).layer(MockConnectInfo(peer));
    for n in 0..MAX_SIGNUPS_PER_IP {
        let busy = signup_from(&app, None, signup_body(&format!("u{n}@acme.test"))).await;
        assert_eq!(
            busy.status,
            StatusCode::SERVICE_UNAVAILABLE,
            "{}",
            busy.body
        );
    }

    let limited = signup_from(&app, None, signup_body("late@acme.test")).await;

    assert_limited(&limited);
}

#[sqlx::test(migrations = "../../migrations")]
async fn behind_a_trusted_proxy_each_client_has_its_own_signup_limit(pool: PgPool) {
    let proxy = IpAddr::from([10, 0, 0, 1]);
    let app = support::app_from(pool, proxy, ClientIpSource::LastForwardedFor);
    exhaust(&app, Some("203.0.113.50, 198.51.100.9"), 0).await;

    let same_client = signup_from(&app, Some("198.51.100.9"), signup_body("a@acme.test")).await;
    let other_client = signup_from(&app, Some("198.51.100.10"), signup_body("b@acme.test")).await;

    assert_limited(&same_client);
    assert_eq!(
        other_client.status,
        StatusCode::CREATED,
        "{}",
        other_client.body
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn forwarded_for_does_not_dodge_the_signup_limit_unless_trusted(pool: PgPool) {
    let app = support::app_from(pool, IpAddr::from([10, 0, 0, 1]), ClientIpSource::Peer);
    for n in 0..MAX_SIGNUPS_PER_IP {
        let spoofed = format!("198.51.100.{n}");
        let reply = signup_from(&app, Some(&spoofed), invalid_signup_body()).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            reply.body
        );
    }

    let limited = signup_from(&app, Some("198.51.100.200"), signup_body("a@acme.test")).await;

    assert_limited(&limited);
}
