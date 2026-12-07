//! Two concurrent changes that would each remove one of a company's last
//! two active owners: exactly one wins (migration 0006's per-company lock).
//!
//! Deterministic, no sleeps: the first change is a transaction held open
//! after its owner check ran (it holds the lock); the second is a real HTTP
//! request. The first commits only once the second is seen waiting on the
//! advisory lock, or has already finished (which, without the lock, it does
//! — and wins too: the bug).

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::time::Duration;

use axum::Router;
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

mod support;

use support::client::{Reply, me, signup};
use support::team::{call, join, my_id, system_role};

struct TwoOwners {
    tenant: Uuid,
    ana: (Uuid, String),
    bia: (Uuid, String),
    manager_role: String,
}

async fn two_owners(app: &Router) -> TwoOwners {
    let ana = signup(app, "ana@acme.test").await.session_cookie();
    let owner_role = system_role(app, &ana, "owner").await;
    let manager_role = system_role(app, &ana, "manager").await;
    let (bia_id, bia) = join(app, &ana, "bia@acme.test", &[&owner_role]).await;
    let tenant = me(app, &ana)
        .await
        .json()
        .pointer("/tenant_id")
        .and_then(Value::as_str)
        .unwrap()
        .parse()
        .unwrap();
    let ana_id = my_id(app, &ana).await.parse().unwrap();
    TwoOwners {
        tenant,
        ana: (ana_id, ana),
        bia: (bia_id.parse().unwrap(), bia),
        manager_role,
    }
}

/// What a TenantTx of `actor` runs, held open after its deferred owner check
/// has fired (SET CONSTRAINTS … IMMEDIATE): it now holds the company's lock.
async fn hold_change(
    pool: &PgPool,
    tenant: Uuid,
    actor: Uuid,
    sql: &'static str,
    target: Uuid,
) -> Transaction<'static, Postgres> {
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
    sqlx::query(sql)
        .bind(target)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SET CONSTRAINTS ALL IMMEDIATE")
        .execute(&mut *tx)
        .await
        .unwrap();
    tx
}

fn spawn_request(
    app: &Router,
    method: Method,
    path: String,
    cookie: &str,
    body: Value,
) -> tokio::task::JoinHandle<Reply> {
    let (app, cookie) = (app.clone(), cookie.to_owned());
    tokio::spawn(async move { call(&app, method, &path, &cookie, Some(body)).await })
}

async fn wait_until_blocked_or_done<T>(pool: &PgPool, task: &tokio::task::JoinHandle<T>) {
    let condition = async {
        while !task.is_finished() && !waiting_on_advisory_lock(pool).await {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), condition)
        .await
        .unwrap();
}

async fn waiting_on_advisory_lock(pool: &PgPool) -> bool {
    let (waiting,): (bool,) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory')",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    waiting
}

/// (email, status, still owner) for every user of the company, by email.
async fn owners(pool: &PgPool, tenant: Uuid) -> Vec<(String, String, bool)> {
    sqlx::query_as(
        "SELECT u.email, u.status, EXISTS (
           SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = u.id AND r.system_key = 'owner')
         FROM users u WHERE u.tenant_id = $1 ORDER BY u.email",
    )
    .bind(tenant)
    .fetch_all(pool)
    .await
    .unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_owners_disabling_each_other_leave_one_active_owner(pool: PgPool) {
    let app = support::app(pool.clone());
    let acme = two_owners(&app).await;
    let disable = "UPDATE users SET status = 'disabled' WHERE id = $1";
    let first = hold_change(&pool, acme.tenant, acme.ana.0, disable, acme.bia.0).await;

    let path = format!("/users/{}/disable", acme.ana.0);
    let second = spawn_request(&app, Method::POST, path, &acme.bia.1, json!({}));
    wait_until_blocked_or_done(&pool, &second).await;
    first.commit().await.unwrap();
    let second = second.await.unwrap();

    assert_eq!(
        second.status,
        StatusCode::CONFLICT,
        "both owners were removed: {}",
        second.body
    );
    assert!(
        second.body.contains("at least one active owner"),
        "{}",
        second.body
    );
    assert_eq!(
        owners(&pool, acme.tenant).await,
        [
            ("ana@acme.test".into(), "active".into(), true),
            ("bia@acme.test".into(), "disabled".into(), true)
        ]
    );
}

/// Crossed paths: a disable (users.status) against a demotion (user_roles)
/// share the same lock.
#[sqlx::test(migrations = "../../migrations")]
async fn a_disable_and_a_demotion_racing_leave_one_active_owner(pool: PgPool) {
    let app = support::app(pool.clone());
    let acme = two_owners(&app).await;
    let disable = "UPDATE users SET status = 'disabled' WHERE id = $1";
    let first = hold_change(&pool, acme.tenant, acme.bia.0, disable, acme.ana.0).await;

    let path = format!("/users/{}", acme.bia.0);
    let body = json!({ "role_ids": [acme.manager_role] });
    let second = spawn_request(&app, Method::PATCH, path, &acme.ana.1, body);
    wait_until_blocked_or_done(&pool, &second).await;
    first.commit().await.unwrap();
    let second = second.await.unwrap();

    assert_eq!(
        second.status,
        StatusCode::CONFLICT,
        "both owners were removed: {}",
        second.body
    );
    assert_eq!(
        owners(&pool, acme.tenant).await,
        [
            ("ana@acme.test".into(), "disabled".into(), true),
            ("bia@acme.test".into(), "active".into(), true)
        ]
    );
}
