//! `POST /users/{id}/password-reset` hardening (migration 0007): who may
//! reset whom, a reset lifting the login lockout, and a login racing a reset.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::time::Duration;

use axum::Router;
use axum::http::{Method, StatusCode};
use identity::MAX_FAILURES_PER_EMAIL;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::client::{PASSWORD, Reply, login, me, signup};
use support::team::{call, join, my_id, system_role};

/// Shape-valid argon2id hash; the database only checks the prefix.
const OTHER_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$b3RoZXJzYWx0$b3RoZXJoYXNo";

async fn post_empty(app: &Router, cookie: &str, path: &str) -> Reply {
    call(app, Method::POST, path, cookie, Some(json!({}))).await
}

async fn reset(app: &Router, cookie: &str, user_id: &str) -> Reply {
    post_empty(app, cookie, &format!("/users/{user_id}/password-reset")).await
}

fn temporary_password(reply: &Reply) -> String {
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let json = reply.json();
    json.pointer("/temporary_password")
        .and_then(Value::as_str)
        .unwrap()
        .to_owned()
}

/// Peers (same permissions) can't reset each other: that would hand over
/// the account. Users strictly below can be reset; disabling a peer keeps
/// the 0006 rule (it hands over nothing and is undone by enabling).
#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_resets_only_users_strictly_below(pool: PgPool) {
    let app = support::app(pool);
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let manager = system_role(&app, &ana, "manager").await;
    let seller = system_role(&app, &ana, "seller").await;
    let (_, max) = join(&app, &ana, "max@acme.test", &[&manager]).await;
    let (mia_id, mia) = join(&app, &ana, "mia@acme.test", &[&manager]).await;
    let (sam_id, _) = join(&app, &ana, "sam@acme.test", &[&seller]).await;

    let peer = reset(&app, &max, &mia_id).await;
    assert_eq!(peer.status, StatusCode::FORBIDDEN, "{}", peer.body);
    assert!(!peer.body.contains("temporary_password"), "{}", peer.body);
    assert_eq!(me(&app, &mia).await.status, StatusCode::OK);
    let mia_login = login(&app, "mia@acme.test", PASSWORD).await;
    assert_eq!(
        mia_login.status,
        StatusCode::NO_CONTENT,
        "{}",
        mia_login.body
    );

    temporary_password(&reset(&app, &max, &sam_id).await);

    let disabled = post_empty(&app, &max, &format!("/users/{mia_id}/disable")).await;
    assert_eq!(disabled.status, StatusCode::NO_CONTENT, "{}", disabled.body);
}

/// Owners reset anyone but themselves, co-owners included: with no
/// self-service reset yet, that is how a co-owner gets back in.
#[sqlx::test(migrations = "../../migrations")]
async fn an_owner_can_reset_a_co_owner(pool: PgPool) {
    let app = support::app(pool);
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let owner = system_role(&app, &ana, "owner").await;
    let (bia_id, bia) = join(&app, &ana, "bia@acme.test", &[&owner]).await;

    let temporary = temporary_password(&reset(&app, &ana, &bia_id).await);

    assert_eq!(me(&app, &bia).await.status, StatusCode::UNAUTHORIZED);
    let fresh = login(&app, "bia@acme.test", &temporary).await;
    assert_eq!(fresh.status, StatusCode::NO_CONTENT, "{}", fresh.body);
}

/// A locked-out user gets in with the temporary password right away: the
/// guesses were against a password that no longer exists.
#[sqlx::test(migrations = "../../migrations")]
async fn a_reset_lifts_the_login_lockout(pool: PgPool) {
    let app = support::app(pool);
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let (bia_id, _) = join(&app, &ana, "bia@acme.test", &[]).await;
    for _ in 0..MAX_FAILURES_PER_EMAIL {
        login(&app, "bia@acme.test", "wrong horse battery").await;
    }
    let locked = login(&app, "bia@acme.test", PASSWORD).await;
    assert_eq!(
        locked.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        locked.body
    );

    let temporary = temporary_password(&reset(&app, &ana, &bia_id).await);

    let fresh = login(&app, "bia@acme.test", &temporary).await;
    assert_eq!(fresh.status, StatusCode::NO_CONTENT, "{}", fresh.body);
}

/// A reset held open by `actor`'s TenantTx, not yet committed.
async fn hold_reset(
    pool: &PgPool,
    tenant: Uuid,
    actor: Uuid,
    target: Uuid,
) -> sqlx::Transaction<'static, sqlx::Postgres> {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(tenant.to_string())
    .bind(actor.to_string())
    .execute(&mut *tx)
    .await
    .unwrap();
    sqlx::query("UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1")
        .bind(target)
        .bind(OTHER_HASH)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx
}

async fn waiting_on_a_row(pool: &PgPool) -> bool {
    let (waiting,): (bool,) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND wait_event IN ('transactionid', 'tuple'))",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    waiting
}

async fn wait_until_blocked_or_done<T>(pool: &PgPool, task: &tokio::task::JoinHandle<T>) {
    let condition = async {
        while !task.is_finished() && !waiting_on_a_row(pool).await {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), condition)
        .await
        .unwrap();
}

async fn live_sessions(pool: &PgPool, user: Uuid) -> i64 {
    let (count,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM sessions WHERE user_id = $1 AND revoked_at IS NULL")
            .bind(user)
            .fetch_one(pool)
            .await
            .unwrap();
    count
}

/// The login verifies the old password (the reset isn't committed yet),
/// then waits on the user row; once the reset commits it finds a different
/// hash and answers the uniform 401. Deterministic: the reset commits only
/// once the login is seen waiting on the row, or has already finished (the
/// bug: it would get 204 and a session for a password that no longer exists).
#[sqlx::test(migrations = "../../migrations")]
async fn a_login_racing_a_reset_gets_no_session(pool: PgPool) {
    let app = support::app(pool.clone());
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let (bia_id, _) = join(&app, &ana, "bia@acme.test", &[]).await;
    let ana_me = me(&app, &ana).await.json();
    let tenant: Uuid = ana_me["tenant_id"].as_str().unwrap().parse().unwrap();
    let ana_id: Uuid = my_id(&app, &ana).await.parse().unwrap();
    let bia_id: Uuid = bia_id.parse().unwrap();
    let resetting = hold_reset(&pool, tenant, ana_id, bia_id).await;

    let racing = app.clone();
    let login = tokio::spawn(async move { login(&racing, "bia@acme.test", PASSWORD).await });
    wait_until_blocked_or_done(&pool, &login).await;
    resetting.commit().await.unwrap();
    let login = login.await.unwrap();

    assert_eq!(login.status, StatusCode::UNAUTHORIZED, "{}", login.body);
    let failure = login.json();
    assert_eq!(failure["detail"], Value::from("invalid email or password"));
    assert_eq!(live_sessions(&pool, bia_id).await, 0);
}
