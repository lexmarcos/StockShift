//! POST /auth/password through the real router and Postgres.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::net::{IpAddr, SocketAddr};

use axum::Router;
use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Request, StatusCode, header};
use axum::routing::get;
use identity::MAX_FAILURES_PER_EMAIL;
use platform::auth::AuthContext;
use platform::client_ip::ClientIpSource;
use serde_json::json;
use sqlx::PgPool;
use stockshift_server::app::router;

mod support;

use support::client::{PASSWORD, Reply, login, me, post, send, signup};

const NEW_PASSWORD: &str = "a brand new passphrase";
const WRONG_PASSWORD: &str = "wrong horse battery";

/// The real router plus `/probe`, a route behind `AuthContext`: no production
/// route uses that extractor yet, and the pending-change 403 lives there.
fn app(pool: PgPool) -> Router {
    let state = support::test_state(pool, ClientIpSource::Peer);
    let probe = Router::new()
        .route(
            "/probe",
            get(|_: AuthContext| async { StatusCode::NO_CONTENT }),
        )
        .with_state(state.clone());
    let peer = SocketAddr::new(IpAddr::from(support::CLIENT_IP), 40_000);
    router(state).merge(probe).layer(MockConnectInfo(peer))
}

async fn change(app: &Router, cookie: &str, current: &str, new: &str) -> Reply {
    let body = json!({ "current_password": current, "new_password": new });
    let request = post("/auth/password")
        .header(header::COOKIE, cookie)
        .body(Body::from(body.to_string()))
        .unwrap();
    send(app, request).await
}

async fn probe(app: &Router, cookie: &str) -> Reply {
    let request = Request::get("/probe")
        .header(header::COOKIE, cookie)
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}

async fn require_password_change(pool: &PgPool, email: &str) {
    sqlx::query("UPDATE users SET must_change_password = true WHERE email = $1")
        .bind(email)
        .execute(pool)
        .await
        .unwrap();
}

fn assert_no_password_in(reply: &Reply) {
    for secret in [PASSWORD, NEW_PASSWORD, WRONG_PASSWORD, "tooshort9"] {
        assert!(
            !reply.body.contains(secret),
            "echoed {secret}: {}",
            reply.body
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn change_keeps_this_session_and_ends_the_users_others(pool: PgPool) {
    let app = app(pool);
    let here = signup(&app, "ana@acme.test").await.session_cookie();
    let elsewhere = login(&app, "ana@acme.test", PASSWORD)
        .await
        .session_cookie();
    let someone_else = signup(&app, "bia@other.test").await.session_cookie();

    let reply = change(&app, &here, PASSWORD, NEW_PASSWORD).await;

    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_eq!(me(&app, &here).await.status, StatusCode::OK);
    assert_eq!(me(&app, &elsewhere).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(me(&app, &someone_else).await.status, StatusCode::OK);
    let old = login(&app, "ana@acme.test", PASSWORD).await;
    assert_eq!(old.status, StatusCode::UNAUTHORIZED);
    let new = login(&app, "ana@acme.test", NEW_PASSWORD).await;
    assert_eq!(new.status, StatusCode::NO_CONTENT);
    let other = login(&app, "bia@other.test", PASSWORD).await;
    assert_eq!(
        other.status,
        StatusCode::NO_CONTENT,
        "another user's password changed"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn change_clears_a_pending_password_change(pool: PgPool) {
    let app = app(pool.clone());
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    require_password_change(&pool, "ana@acme.test").await;
    let blocked = probe(&app, &cookie).await;
    assert_eq!(blocked.status, StatusCode::FORBIDDEN, "{}", blocked.body);
    assert!(
        blocked.body.contains("password change required"),
        "{}",
        blocked.body
    );

    let reply = change(&app, &cookie, PASSWORD, NEW_PASSWORD).await;

    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_eq!(probe(&app, &cookie).await.status, StatusCode::NO_CONTENT);
    assert_eq!(
        me(&app, &cookie).await.json()["must_change_password"],
        false
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn wrong_current_password_is_422_and_changes_nothing(pool: PgPool) {
    let app = app(pool.clone());
    let here = signup(&app, "ana@acme.test").await.session_cookie();
    let elsewhere = login(&app, "ana@acme.test", PASSWORD)
        .await
        .session_cookie();
    require_password_change(&pool, "ana@acme.test").await;

    // A wrong password and one outside the policy look the same.
    let mut bodies = Vec::new();
    for current in [WRONG_PASSWORD, "short"] {
        let reply = change(&app, &here, current, NEW_PASSWORD).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            reply.body
        );
        assert_eq!(reply.json()["detail"], "current_password is incorrect");
        assert_no_password_in(&reply);
        bodies.push(reply.body);
    }
    bodies.dedup();
    assert_eq!(bodies.len(), 1, "{bodies:?}");

    assert_eq!(me(&app, &elsewhere).await.status, StatusCode::OK);
    assert_eq!(me(&app, &here).await.json()["must_change_password"], true);
    let kept = login(&app, "ana@acme.test", PASSWORD).await;
    assert_eq!(kept.status, StatusCode::NO_CONTENT, "{}", kept.body);
}

#[sqlx::test(migrations = "../../migrations")]
async fn invalid_new_passwords_are_422_and_not_counted_as_guesses(pool: PgPool) {
    let app = app(pool.clone());
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    require_password_change(&pool, "ana@acme.test").await;
    let cases = [
        ("tooshort9", "new_password: password has 9 characters"),
        (PASSWORD, "new_password must differ from current_password"),
    ];

    for (new, detail) in cases {
        let reply = change(&app, &cookie, PASSWORD, new).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            reply.body
        );
        let text = reply.json()["detail"].as_str().unwrap().to_owned();
        assert!(text.starts_with(detail), "{text}");
        assert_no_password_in(&reply);
    }

    assert_eq!(me(&app, &cookie).await.json()["must_change_password"], true);
    let (failures,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM login_attempts WHERE NOT succeeded")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(failures, 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn failed_changes_spend_the_login_budget(pool: PgPool) {
    let app = app(pool);
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    for _ in 0..MAX_FAILURES_PER_EMAIL {
        let reply = change(&app, &cookie, WRONG_PASSWORD, NEW_PASSWORD).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            reply.body
        );
    }

    let locked = change(&app, &cookie, PASSWORD, NEW_PASSWORD).await;

    assert_eq!(
        locked.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        locked.body
    );
    assert_eq!(locked.headers.get(header::RETRY_AFTER).unwrap(), "900");
    let login = login(&app, "ana@acme.test", PASSWORD).await;
    assert_eq!(login.status, StatusCode::TOO_MANY_REQUESTS);
}

#[sqlx::test(migrations = "../../migrations")]
async fn failed_logins_also_lock_password_changes(pool: PgPool) {
    let app = app(pool);
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    for _ in 0..MAX_FAILURES_PER_EMAIL {
        let reply = login(&app, "ana@acme.test", WRONG_PASSWORD).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    }

    let locked = change(&app, &cookie, PASSWORD, NEW_PASSWORD).await;

    assert_eq!(
        locked.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        locked.body
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_successful_change_resets_the_email_counter(pool: PgPool) {
    let app = app(pool);
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    for _ in 1..MAX_FAILURES_PER_EMAIL {
        change(&app, &cookie, WRONG_PASSWORD, NEW_PASSWORD).await;
    }
    let reply = change(&app, &cookie, PASSWORD, NEW_PASSWORD).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);

    for _ in 1..MAX_FAILURES_PER_EMAIL {
        login(&app, "ana@acme.test", WRONG_PASSWORD).await;
    }
    let reply = login(&app, "ana@acme.test", NEW_PASSWORD).await;

    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_logged_out_session_cannot_change_the_password(pool: PgPool) {
    let app = app(pool);
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    let logout = post("/auth/logout")
        .header(header::COOKIE, &cookie)
        .body(Body::empty())
        .unwrap();
    assert_eq!(send(&app, logout).await.status, StatusCode::NO_CONTENT);

    let reply = change(&app, &cookie, PASSWORD, NEW_PASSWORD).await;

    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.body);
    let kept = login(&app, "ana@acme.test", PASSWORD).await;
    assert_eq!(kept.status, StatusCode::NO_CONTENT);
}
