//! Signup, login, logout and me through the real router and Postgres.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::net::IpAddr;
use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{HeaderMap, Request, StatusCode, header};
use identity::{MAX_FAILURES_PER_EMAIL, MAX_FAILURES_PER_IP};
use platform::auth::password::{HashCost, PasswordHasher};
use platform::client_ip::ClientIpSource;
use serde_json::{Value, json};
use sqlx::PgPool;
use stockshift_server::app::{AppState, router};
use tower::ServiceExt;

mod support;

const PASSWORD: &str = "correct horse battery";

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: String,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }

    /// `stockshift_session=<token>` from Set-Cookie, ready for a Cookie header.
    fn session_cookie(&self) -> String {
        let set_cookie = self
            .headers
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap();
        set_cookie.split(';').next().unwrap().to_owned()
    }
}

async fn send(app: &Router, request: Request<Body>) -> Reply {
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
fn post(path: &str) -> axum::http::request::Builder {
    Request::post(path)
        .header(header::ORIGIN, support::WEB_ORIGIN)
        .header(header::CONTENT_TYPE, "application/json")
}

async fn post_json(app: &Router, path: &str, body: Value) -> Reply {
    let request = post(path).body(Body::from(body.to_string())).unwrap();
    send(app, request).await
}

async fn signup(app: &Router, email: &str) -> Reply {
    let body = json!({
        "company_name": "  Acme Perfumes ",
        "display_name": "Ana",
        "email": email,
        "password": PASSWORD,
    });
    post_json(app, "/auth/signup", body).await
}

async fn login(app: &Router, email: &str, password: &str) -> Reply {
    post_json(
        app,
        "/auth/login",
        json!({ "email": email, "password": password }),
    )
    .await
}

async fn me(app: &Router, cookie: &str) -> Reply {
    let request = Request::get("/auth/me")
        .header(header::COOKIE, cookie)
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}

#[sqlx::test(migrations = "../../migrations")]
async fn signup_creates_the_company_and_logs_the_owner_in(pool: PgPool) {
    let app = support::app(pool);

    let created = signup(&app, " Ana@Acme.TEST ").await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);

    let profile = me(&app, &created.session_cookie()).await;
    assert_eq!(profile.status, StatusCode::OK, "{}", profile.body);
    let profile = profile.json();
    assert_eq!(profile["email"], "ana@acme.test");
    assert_eq!(profile["display_name"], "Ana");
    assert_eq!(profile["company_name"], "Acme Perfumes");
    assert_eq!(
        profile["permissions"],
        json!(["roles.manage", "users.manage"])
    );
    assert_eq!(profile["must_change_password"], false);
}

#[sqlx::test(migrations = "../../migrations")]
async fn email_is_unique_regardless_of_case(pool: PgPool) {
    let app = support::app(pool);
    assert_eq!(
        signup(&app, "ana@acme.test").await.status,
        StatusCode::CREATED
    );

    let again = signup(&app, "ANA@acme.test").await;

    assert_eq!(again.status, StatusCode::CONFLICT, "{}", again.body);
}

#[sqlx::test(migrations = "../../migrations")]
async fn invalid_signups_are_422_and_never_echo_the_password(pool: PgPool) {
    let app = support::app(pool.clone());
    let base = json!({ "company_name": "Acme", "display_name": "Ana", "email": "ana@acme.test", "password": PASSWORD });
    let cases = [
        ("password", json!("tooshort9")),
        ("email", json!("ana@@acme")),
        ("company_name", json!("   ")),
        ("display_name", json!("Ana\nMaria")),
    ];

    for (field, value) in cases {
        let mut body = base.clone();
        body[field] = value;
        let reply = post_json(&app, "/auth/signup", body).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{field}: {}",
            reply.body
        );
        assert!(
            !reply.body.contains("tooshort9"),
            "password echoed: {}",
            reply.body
        );
    }

    let (tenants,): (i64,) = sqlx::query_as("SELECT count(*) FROM tenants")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(tenants, 0, "a rejected signup left a company behind");
}

#[sqlx::test(migrations = "../../migrations")]
async fn login_opens_a_new_session(pool: PgPool) {
    let app = support::app(pool);
    let first = signup(&app, "ana@acme.test").await.session_cookie();

    let reply = login(&app, "Ana@Acme.test", PASSWORD).await;

    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    assert_ne!(reply.session_cookie(), first);
    assert_eq!(
        me(&app, &reply.session_cookie()).await.status,
        StatusCode::OK
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn every_login_failure_looks_the_same(pool: PgPool) {
    let app = support::app(pool.clone());
    signup(&app, "ana@acme.test").await;
    signup(&app, "bia@acme.test").await;
    sqlx::query("UPDATE users SET status = 'disabled' WHERE email = 'bia@acme.test'")
        .execute(&pool)
        .await
        .unwrap();
    let attempts = [
        ("ana@acme.test", "wrong horse battery"),
        ("nobody@acme.test", PASSWORD),
        ("bia@acme.test", PASSWORD),
        ("ana@acme.test", "short"),
        ("not-an-email", PASSWORD),
    ];

    let mut bodies = Vec::new();
    for (email, password) in attempts {
        let reply = login(&app, email, password).await;
        assert_eq!(
            reply.status,
            StatusCode::UNAUTHORIZED,
            "{email}: {}",
            reply.body
        );
        assert!(
            reply.headers.get(header::SET_COOKIE).is_none(),
            "{email} got a cookie"
        );
        bodies.push(reply.body);
    }
    bodies.dedup();
    assert_eq!(bodies.len(), 1, "failure bodies differ: {bodies:?}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn too_many_failures_lock_the_email_even_for_the_right_password(pool: PgPool) {
    let app = support::app(pool);
    signup(&app, "ana@acme.test").await;
    for _ in 0..MAX_FAILURES_PER_EMAIL {
        assert_eq!(
            login(&app, "ana@acme.test", "wrong horse battery")
                .await
                .status,
            StatusCode::UNAUTHORIZED
        );
    }

    let locked = login(&app, "ana@acme.test", PASSWORD).await;

    assert_eq!(
        locked.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        locked.body
    );
    assert_eq!(locked.headers.get(header::RETRY_AFTER).unwrap(), "900");
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_success_resets_the_email_counter(pool: PgPool) {
    let app = support::app(pool);
    signup(&app, "ana@acme.test").await;

    for _ in 0..2 {
        for _ in 1..MAX_FAILURES_PER_EMAIL {
            login(&app, "ana@acme.test", "wrong horse battery").await;
        }
        let reply = login(&app, "ana@acme.test", PASSWORD).await;
        assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    }
}

/// Spray one wrong password over many unknown emails from `app`.
async fn spray(app: &Router, forwarded_for: Option<&str>) {
    for n in 0..MAX_FAILURES_PER_IP {
        let body =
            json!({ "email": format!("guess{n}@acme.test"), "password": "wrong horse battery" });
        let mut request = post("/auth/login");
        if let Some(ip) = forwarded_for {
            request = request.header("x-forwarded-for", ip);
        }
        let reply = send(app, request.body(Body::from(body.to_string())).unwrap()).await;
        assert_eq!(
            reply.status,
            StatusCode::UNAUTHORIZED,
            "attempt {n}: {}",
            reply.body
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn too_many_failures_from_one_ip_lock_that_ip_only(pool: PgPool) {
    let attacker = support::app_from(
        pool.clone(),
        IpAddr::from([198, 51, 100, 1]),
        ClientIpSource::Peer,
    );
    let office = support::app_from(pool, IpAddr::from([198, 51, 100, 2]), ClientIpSource::Peer);
    signup(&office, "ana@acme.test").await;

    spray(&attacker, None).await;

    assert_eq!(
        login(&attacker, "ana@acme.test", PASSWORD).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        login(&office, "ana@acme.test", PASSWORD).await.status,
        StatusCode::NO_CONTENT
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn forwarded_for_is_ignored_unless_trusted(pool: PgPool) {
    let peer = IpAddr::from([10, 0, 0, 1]);
    let untrusting = support::app_from(pool.clone(), peer, ClientIpSource::Peer);
    signup(&untrusting, "ana@acme.test").await;

    // A client can't dodge the limit by inventing X-Forwarded-For values.
    spray(&untrusting, Some("198.51.100.9")).await;
    let request = post("/auth/login")
        .header("x-forwarded-for", "198.51.100.10")
        .body(Body::from(
            json!({ "email": "ana@acme.test", "password": PASSWORD }).to_string(),
        ))
        .unwrap();
    assert_eq!(
        send(&untrusting, request).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn behind_a_trusted_proxy_each_client_has_its_own_limit(pool: PgPool) {
    let proxy = IpAddr::from([10, 0, 0, 1]);
    let app = support::app_from(pool, proxy, ClientIpSource::LastForwardedFor);
    signup(&app, "ana@acme.test").await;

    spray(&app, Some("203.0.113.50, 198.51.100.9")).await;

    let from = |ip: &str| {
        post("/auth/login")
            .header("x-forwarded-for", ip)
            .body(Body::from(
                json!({ "email": "ana@acme.test", "password": PASSWORD }).to_string(),
            ))
            .unwrap()
    };
    assert_eq!(
        send(&app, from("198.51.100.9")).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        send(&app, from("198.51.100.10")).await.status,
        StatusCode::NO_CONTENT
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn logout_revokes_the_session_and_clears_the_cookie(pool: PgPool) {
    let app = support::app(pool);
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();

    let request = Request::post("/auth/logout")
        .header(header::ORIGIN, support::WEB_ORIGIN)
        .header(header::COOKIE, &cookie)
        .body(Body::empty())
        .unwrap();
    let reply = send(&app, request).await;

    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    let cleared = reply
        .headers
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap();
    assert!(cleared.contains("Max-Age=0"), "{cleared}");
    assert_eq!(me(&app, &cookie).await.status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../migrations")]
async fn me_still_answers_during_a_pending_password_change(pool: PgPool) {
    let app = support::app(pool.clone());
    let cookie = signup(&app, "ana@acme.test").await.session_cookie();
    sqlx::query("UPDATE users SET must_change_password = true")
        .execute(&pool)
        .await
        .unwrap();

    let reply = me(&app, &cookie).await;

    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["must_change_password"], true);
}

#[sqlx::test(migrations = "../../migrations")]
async fn cross_origin_signup_is_rejected_before_creating_anything(pool: PgPool) {
    let app = support::app(pool.clone());
    let body = json!({ "company_name": "Acme", "display_name": "Ana", "email": "ana@acme.test", "password": PASSWORD });
    let request = Request::post("/auth/signup")
        .header(header::ORIGIN, "https://evil.test")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();

    assert_eq!(send(&app, request).await.status, StatusCode::FORBIDDEN);
    let (users,): (i64,) = sqlx::query_as("SELECT count(*) FROM users")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(users, 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn saturated_hashing_answers_503(pool: PgPool) {
    let no_slots =
        PasswordHasher::new(HashCost::FAST_FOR_TESTS, 0, Duration::from_millis(10)).unwrap();
    let base = support::test_state(pool.clone(), ClientIpSource::Peer);
    let state = AppState::new(base.db.clone(), no_slots, base.http.clone());
    let app = router(state).layer(MockConnectInfo(std::net::SocketAddr::from((
        support::CLIENT_IP,
        1,
    ))));

    let reply = signup(&app, "ana@acme.test").await;

    assert_eq!(
        reply.status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        reply.body
    );
}

/// password_hash is reachable only through the auth_* functions.
#[sqlx::test(migrations = "../../migrations")]
async fn app_role_can_read_users_but_not_password_hashes(pool: PgPool) {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SELECT id, email, display_name, status FROM users")
        .execute(&mut *tx)
        .await
        .unwrap();

    let denied = sqlx::query("SELECT password_hash FROM users")
        .execute(&mut *tx)
        .await
        .unwrap_err();

    let code = denied.as_database_error().and_then(|db| db.code()).unwrap();
    assert_eq!(code, "42501", "{denied}");
}

async fn signup_raw(app: &Router, content_type: Option<&str>, body: &str) -> Reply {
    let mut request = Request::post("/auth/signup").header(header::ORIGIN, support::WEB_ORIGIN);
    if let Some(content_type) = content_type {
        request = request.header(header::CONTENT_TYPE, content_type);
    }
    send(app, request.body(Body::from(body.to_owned())).unwrap()).await
}

/// Bad bodies are problem+json like every other error, name the field, and
/// never repeat what was sent (it could be a password).
#[sqlx::test(migrations = "../../migrations")]
async fn bad_bodies_are_problem_json_without_echoing_values(pool: PgPool) {
    let app = support::app(pool);
    let json = Some("application/json");
    let cases = [
        (
            json,
            r#"{"company_name": "#,
            StatusCode::UNPROCESSABLE_ENTITY,
            "malformed JSON body",
        ),
        (
            json,
            r#"{"company_name":"A","display_name":"B","password":"correct horse battery"}"#,
            StatusCode::UNPROCESSABLE_ENTITY,
            "missing field `email`",
        ),
        (
            json,
            r#"{"company_name":"A","display_name":"B","email":"a@b.c","password":98765432109}"#,
            StatusCode::UNPROCESSABLE_ENTITY,
            "field `password`",
        ),
        (
            json,
            r#"{"company_name":"A","display_name":"B","email":"a@b.c","password":{"x":"secret-in-object"}}"#,
            StatusCode::UNPROCESSABLE_ENTITY,
            "field `password`",
        ),
        (
            json,
            r#"["secret-in-array"]"#,
            StatusCode::UNPROCESSABLE_ENTITY,
            "wrong shape",
        ),
        (
            json,
            r#"{"company_name":"A","display_name":"B","email":"a@b.c","password":"correct horse battery"} trailing"#,
            StatusCode::UNPROCESSABLE_ENTITY,
            "unexpected content",
        ),
        (
            None,
            "{}",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "application/json",
        ),
        (
            Some("text/plain"),
            "{}",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "application/json",
        ),
    ];

    for (content_type, body, status, detail) in cases {
        let reply = signup_raw(&app, content_type, body).await;
        assert_eq!(reply.status, status, "{body}: {}", reply.body);
        assert_eq!(
            reply.headers.get(header::CONTENT_TYPE).unwrap(),
            "application/problem+json",
            "{body}"
        );
        assert!(
            reply.json()["detail"].as_str().unwrap().contains(detail),
            "{body}: {}",
            reply.body
        );
        for secret in [
            "98765432109",
            "secret-in-object",
            "secret-in-array",
            "correct horse battery",
        ] {
            assert!(
                !reply.body.contains(secret),
                "echoed {secret}: {}",
                reply.body
            );
        }
    }

    let ok = signup_raw(&app, Some("application/json; charset=utf-8"), r#"{"company_name":"A","display_name":"B","email":"a@b.c","password":"correct horse battery"}"#).await;
    assert_eq!(ok.status, StatusCode::CREATED, "{}", ok.body);
}
