//! The request-side guards: session cookie → AuthContext, permissions,
//! pending password change, the permission catalog, and the CSRF origin check.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "integration test: a failed setup must fail the test"
)]

use axum::body::{Body, to_bytes};
use axum::extract::FromRef;
use axum::http::{Request, StatusCode, header};
use axum::routing::{get, post};
use axum::{Router, middleware};
use platform::auth::AuthContext;
use platform::auth::cookie::{SESSION_COOKIE, SessionCookie};
use platform::auth::extract::{AnySession, Authorized};
use platform::auth::password::PasswordHash;
use platform::auth::permission::{Permission, require};
use platform::auth::session_token::SessionToken;
use platform::auth::store::AuthStore;
use platform::db::Database;
use platform::http::{AllowedOrigins, reject_cross_origin_writes};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
/// Another salt: a different, still parseable, hash.
const OTHER_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$b3RoZXJzYWx0$aGFzaGhhc2hoYXNo";
const WEB_ORIGIN: &str = "https://app.stockshift.test";

#[derive(Clone)]
struct TestState {
    store: AuthStore,
}

impl FromRef<TestState> for AuthStore {
    fn from_ref(state: &TestState) -> Self {
        state.store.clone()
    }
}

fn app(pool: PgPool) -> Router {
    let state = TestState {
        store: AuthStore::new(Database::from_pool(pool)),
    };
    let origins = AllowedOrigins::new([WEB_ORIGIN.to_owned()]);
    Router::new()
        .route("/any", get(|_: AnySession| async { "any" }))
        .route("/me", get(|_: AuthContext| async { "me" }))
        .route(
            "/users",
            get(|_: Authorized<require::UsersManage>| async { "users" }),
        )
        .route("/write", post(|| async { "written" }))
        .layer(middleware::from_fn_with_state(
            origins,
            reject_cross_origin_writes,
        ))
        .with_state(state)
}

fn token(seed: u8) -> SessionToken {
    SessionToken::from_bytes_for_tests([seed; 32])
}

/// Company "Acme" whose owner holds the session `token(seed)`.
async fn signup(pool: &PgPool, seed: u8) -> Uuid {
    let tenant_id = Uuid::now_v7();
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, $3, 'Ana', $4, $5, $6, now() + interval '30 days')",
    )
    .bind(tenant_id)
    .bind(Uuid::now_v7())
    .bind(format!("owner{seed}@acme.test"))
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(token(seed).hash().as_bytes().as_slice())
    .execute(pool)
    .await
    .unwrap();
    tenant_id
}

/// A member with a default role and a live session `token(seed)`.
async fn add_member(pool: &PgPool, tenant_id: Uuid, system_key: &str, seed: u8) {
    let user_id = Uuid::now_v7();
    sqlx::query(
        "WITH u AS (INSERT INTO users (id, tenant_id, email, display_name, password_hash)
                    VALUES ($1, $2, $3, 'Member', $4) RETURNING id),
              r AS (INSERT INTO user_roles (tenant_id, user_id, role_id)
                    SELECT $2, $1, id FROM roles WHERE tenant_id = $2 AND system_key = $5)
         INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
         SELECT $6, $2, id, $7, now() + interval '1 day' FROM u",
    )
    .bind(user_id)
    .bind(tenant_id)
    .bind(format!("member{seed}@acme.test"))
    .bind(FAKE_HASH)
    .bind(system_key)
    .bind(Uuid::now_v7())
    .bind(token(seed).hash().as_bytes().as_slice())
    .execute(pool)
    .await
    .unwrap();
}

async fn call(app: &Router, request: Request<Body>) -> (StatusCode, String) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8_lossy(&body).into_owned())
}

fn get_with_cookie(path: &str, cookie: Option<&str>) -> Request<Body> {
    let mut builder = Request::get(path);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    builder.body(Body::empty()).unwrap()
}

fn session_cookie(seed: u8) -> String {
    format!("theme=dark; {SESSION_COOKIE}={}", token(seed).encode())
}

#[sqlx::test(migrations = "../../migrations")]
async fn protected_routes_reject_missing_or_bad_sessions(pool: PgPool) {
    signup(&pool, 1).await;
    let app = app(pool);
    let bad_cookies = [
        None,
        Some(format!("{SESSION_COOKIE}=not-a-token")),
        Some(format!("{SESSION_COOKIE}={}", token(99).encode())),
    ];

    for cookie in bad_cookies {
        for path in ["/any", "/me", "/users"] {
            let (status, _) = call(&app, get_with_cookie(path, cookie.as_deref())).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{path} with {cookie:?}");
        }
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn owner_reaches_everything(pool: PgPool) {
    signup(&pool, 1).await;
    let app = app(pool);

    for path in ["/any", "/me", "/users"] {
        let (status, _) = call(&app, get_with_cookie(path, Some(&session_cookie(1)))).await;
        assert_eq!(status, StatusCode::OK, "{path}");
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn missing_permission_is_forbidden_and_named(pool: PgPool) {
    let tenant_id = signup(&pool, 1).await;
    add_member(&pool, tenant_id, "seller", 2).await;
    let app = app(pool);

    let (status, body) = call(&app, get_with_cookie("/users", Some(&session_cookie(2)))).await;

    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(body.contains("users.manage"), "{body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn pending_password_change_only_reaches_any_session_routes(pool: PgPool) {
    signup(&pool, 1).await;
    sqlx::query("UPDATE users SET must_change_password = true")
        .execute(&pool)
        .await
        .unwrap();
    let app = app(pool);
    let cookie = session_cookie(1);

    let (any, _) = call(&app, get_with_cookie("/any", Some(&cookie))).await;
    let (me, body) = call(&app, get_with_cookie("/me", Some(&cookie))).await;

    assert_eq!(any, StatusCode::OK);
    assert_eq!(me, StatusCode::FORBIDDEN);
    assert!(body.contains("password change required"), "{body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn revoked_session_stops_working_immediately(pool: PgPool) {
    signup(&pool, 1).await;
    let store = AuthStore::new(Database::from_pool(pool.clone()));
    let app = app(pool);

    store.revoke_session(&token(1).hash()).await.unwrap();
    let (status, _) = call(&app, get_with_cookie("/me", Some(&session_cookie(1)))).await;

    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../migrations")]
async fn rust_permission_enum_matches_the_database_catalog(pool: PgPool) {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    let rows: Vec<(String,)> = sqlx::query_as("SELECT code FROM permissions ORDER BY code")
        .fetch_all(&mut *tx)
        .await
        .unwrap();
    let in_db: Vec<String> = rows.into_iter().map(|(code,)| code).collect();

    let mut in_rust: Vec<String> = Permission::ALL
        .iter()
        .map(|p| p.code().to_owned())
        .collect();
    in_rust.sort();

    assert_eq!(
        in_rust, in_db,
        "Permission enum and `permissions` table drifted"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn unknown_permission_codes_are_ignored_not_fatal(pool: PgPool) {
    let tenant_id = signup(&pool, 1).await;
    add_member(&pool, tenant_id, "seller", 2).await;
    // A newer migration added a permission this binary doesn't know yet.
    for statement in [
        "INSERT INTO permissions (code) VALUES ('future.thing')",
        "INSERT INTO role_permissions (tenant_id, role_id, permission)
         SELECT tenant_id, id, 'future.thing' FROM roles WHERE system_key = 'seller'",
    ] {
        sqlx::query(statement).execute(&pool).await.unwrap();
    }
    let store = AuthStore::new(Database::from_pool(pool));

    let context = store
        .resolve_session(&token(2).hash())
        .await
        .unwrap()
        .unwrap();

    // The seller holds sales.create since 0019; the unknown code is dropped.
    let held: Vec<Permission> = context.permissions().collect();
    assert_eq!(held, [Permission::SalesCreate]);
}

fn post_write(origin: Option<&str>, fetch_site: Option<&str>) -> Request<Body> {
    let mut builder = Request::post("/write");
    if let Some(origin) = origin {
        builder = builder.header(header::ORIGIN, origin);
    }
    if let Some(site) = fetch_site {
        builder = builder.header("sec-fetch-site", site);
    }
    builder.body(Body::empty()).unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn writes_from_foreign_origins_are_rejected(pool: PgPool) {
    let app = app(pool);
    let cases = [
        (Some(WEB_ORIGIN), None, StatusCode::OK),
        (Some("https://evil.test"), None, StatusCode::FORBIDDEN),
        (None, Some("cross-site"), StatusCode::FORBIDDEN),
        (None, Some("same-origin"), StatusCode::OK),
        (None, None, StatusCode::OK),
    ];

    for (origin, fetch_site, expected) in cases {
        let (status, _) = call(&app, post_write(origin, fetch_site)).await;
        assert_eq!(
            status, expected,
            "origin={origin:?} sec-fetch-site={fetch_site:?}"
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn reads_are_never_blocked_by_origin(pool: PgPool) {
    signup(&pool, 1).await;
    let app = app(pool);
    let request = Request::get("/me")
        .header(header::ORIGIN, "https://evil.test")
        .header(header::COOKIE, session_cookie(1))
        .body(Body::empty())
        .unwrap();

    let (status, _) = call(&app, request).await;

    assert_eq!(status, StatusCode::OK);
}

#[test]
fn session_cookie_is_hardened_and_secure_by_default() {
    let issued = SessionCookie::secure().issue(&token(1));
    let issued = issued.to_str().unwrap();
    for attribute in [
        "HttpOnly",
        "SameSite=Lax",
        "Path=/",
        "Max-Age=2592000",
        "Secure",
    ] {
        assert!(issued.contains(attribute), "missing {attribute}: {issued}");
    }

    let local = SessionCookie::insecure_for_local_http().issue(&token(1));
    assert!(!local.to_str().unwrap().contains("Secure"));

    let cleared = SessionCookie::secure().clear();
    assert!(cleared.to_str().unwrap().contains("Max-Age=0"));
}

/// A second active owner in `user_id`'s company, so disabling that user
/// doesn't trip the last-owner rule (migration 0006).
async fn add_backup_owner(pool: &PgPool, user_id: Uuid) {
    sqlx::query(
        "WITH target AS (SELECT tenant_id FROM users WHERE id = $1),
         backup AS (
           INSERT INTO users (id, tenant_id, email, display_name, password_hash)
           SELECT gen_random_uuid(), tenant_id, 'backup-' || $1 || '@acme.test', 'Backup', $2
           FROM target RETURNING id, tenant_id)
         INSERT INTO user_roles (tenant_id, user_id, role_id)
         SELECT b.tenant_id, b.id, r.id FROM backup b
         JOIN roles r ON r.tenant_id = b.tenant_id AND r.system_key = 'owner'",
    )
    .bind(user_id)
    .bind(FAKE_HASH)
    .execute(pool)
    .await
    .unwrap();
}

/// A user disabled between the password check and the insert gets no
/// session: the database refuses (P0002) and the store reports `false`.
#[sqlx::test(migrations = "../../migrations")]
async fn open_session_refuses_a_disabled_user(pool: PgPool) {
    signup(&pool, 1).await;
    let (user_id,): (Uuid,) = sqlx::query_as("SELECT id FROM users")
        .fetch_one(&pool)
        .await
        .unwrap();
    let user_id = kernel::UserId::from_uuid(user_id);
    let store = AuthStore::new(Database::from_pool(pool.clone()));
    let now = time::OffsetDateTime::now_utc();
    let verified = PasswordHash::parse(FAKE_HASH.to_owned()).unwrap();

    assert!(
        store
            .open_session(user_id, &verified, &token(5).hash(), now)
            .await
            .unwrap()
    );

    add_backup_owner(&pool, user_id.as_uuid()).await;
    sqlx::query("UPDATE users SET status = 'disabled' WHERE id = $1")
        .bind(user_id.as_uuid())
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        !store
            .open_session(user_id, &verified, &token(6).hash(), now)
            .await
            .unwrap()
    );
    assert!(
        store
            .resolve_session(&token(6).hash())
            .await
            .unwrap()
            .is_none()
    );
}

/// A password replaced between the check and the insert (a reset, or the
/// user's own change) opens no session for the old one (migration 0007).
#[sqlx::test(migrations = "../../migrations")]
async fn open_session_refuses_a_hash_that_was_replaced(pool: PgPool) {
    signup(&pool, 1).await;
    let (user_id,): (Uuid,) = sqlx::query_as("SELECT id FROM users")
        .fetch_one(&pool)
        .await
        .unwrap();
    let store = AuthStore::new(Database::from_pool(pool.clone()));
    let now = time::OffsetDateTime::now_utc();
    let verified = PasswordHash::parse(FAKE_HASH.to_owned()).unwrap();
    sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1")
        .bind(user_id)
        .bind(OTHER_HASH)
        .execute(&pool)
        .await
        .unwrap();

    let user_id = kernel::UserId::from_uuid(user_id);
    let (stale, fresh) = (token(5).hash(), token(6).hash());
    let opened = store.open_session(user_id, &verified, &stale, now);
    assert!(!opened.await.unwrap(), "a session opened with a stale hash");
    let current = PasswordHash::parse(OTHER_HASH.to_owned()).unwrap();
    let reopened = store.open_session(user_id, &current, &fresh, now);
    assert!(reopened.await.unwrap());
}
