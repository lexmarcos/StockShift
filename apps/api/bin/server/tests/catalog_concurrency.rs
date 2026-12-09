//! Concurrent writes can't break the per-product variant rules: the
//! deferred check takes a per-product advisory lock (migration 0010), so
//! two archives of a product's last two active variants serialize and the
//! second sees the first. One transaction holds its checked change open;
//! the other request must wait for it, then fail.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::time::Duration;

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

mod support;

use support::catalog::{expect, id_of, owner_only, perfume, variant};
use support::team::{call, get};

/// Archives `variant` as the app role and runs the deferred checks now
/// (taking the advisory lock), keeping the transaction open.
async fn hold_archive(
    pool: &PgPool,
    tenant: &str,
    actor: &str,
    variant: &str,
) -> Transaction<'static, Postgres> {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(tenant)
    .bind(actor)
    .execute(&mut *tx)
    .await
    .unwrap();
    sqlx::query("UPDATE variants SET archived = true WHERE id = $1")
        .bind(variant.parse::<Uuid>().unwrap())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SET CONSTRAINTS ALL IMMEDIATE")
        .execute(&mut *tx)
        .await
        .unwrap();
    tx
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

#[sqlx::test(migrations = "../../migrations")]
async fn concurrent_archives_keep_one_active_variant(pool: PgPool) {
    let app = support::app(pool.clone());
    let ana = owner_only(&app, "acme").await;
    let me = expect(&get(&app, "/auth/me", &ana).await, StatusCode::OK);
    let (tenant, actor) = (
        me["tenant_id"].as_str().unwrap(),
        me["user_id"].as_str().unwrap(),
    );
    let product = perfume(&app, &ana).await;
    let big = id_of(variant(&product, "100 ml"));
    let small = id_of(variant(&product, "50 ml"));

    let first = hold_archive(&pool, tenant, actor, &big).await;
    let (app2, cookie) = (app.clone(), ana.clone());
    let path = format!("/catalog/variants/{small}/archive");
    let second =
        tokio::spawn(
            async move { call(&app2, Method::POST, &path, &cookie, Some(json!({}))).await },
        );
    wait_until_blocked_or_done(&pool, &second).await;
    first.commit().await.unwrap();
    let second = second.await.unwrap();

    expect(&second, StatusCode::CONFLICT);
    let shown = expect(
        &get(
            &app,
            &format!("/catalog/products/{}", id_of(&product)),
            &ana,
        )
        .await,
        StatusCode::OK,
    );
    let active: Vec<&Value> = shown["variants"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["archived"] == false)
        .collect();
    assert_eq!(active.len(), 1, "{shown}");
}
