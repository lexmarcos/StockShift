//! Concurrent receive/complete of one transfer and scan/close of one count:
//! one transaction holds its change open (as the app role, like the API),
//! the other request must wait for its lock (seen in pg_stat_activity, not
//! guessed with sleeps), then see the committed result. Nothing moves twice.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::time::Duration;

use axum::Router;
use axum::http::StatusCode;
use sqlx::{PgPool, Postgres, Transaction};
use tokio::task::JoinHandle;

mod support;

use support::catalog::expect;
use support::client::Reply;
use support::inventory::{product_variant, receive, write_off, write_off_body};
use support::moves::{
    close, codes_in, complete, count, receive_units, scan, show_transfer, sides, transfer,
    unit_states, where_is,
};
use support::team::get;

/// A transaction as the API opens it for the user behind `cookie`.
async fn as_api(pool: &PgPool, app: &Router, cookie: &str) -> Transaction<'static, Postgres> {
    let me = expect(&get(app, "/auth/me", cookie).await, StatusCode::OK);
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(me["tenant_id"].as_str().unwrap())
    .bind(me["user_id"].as_str().unwrap())
    .execute(&mut *tx)
    .await
    .unwrap();
    tx
}

async fn exec(tx: &mut Transaction<'static, Postgres>, sql: String) {
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .execute(&mut **tx)
        .await
        .unwrap();
}

async fn waiting_on_a_lock(pool: &PgPool) -> bool {
    let (waiting,): (bool,) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock')",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    waiting
}

/// Returns once `task` waits on a row lock; fails if it finished instead.
async fn until_blocked(pool: &PgPool, task: &JoinHandle<Reply>) {
    let condition = async {
        while !task.is_finished() && !waiting_on_a_lock(pool).await {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), condition)
        .await
        .unwrap();
    assert!(
        !task.is_finished(),
        "the request must wait for the open transaction"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_completion_waits_for_a_receipt_and_settles_only_the_rest(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &x.natal_op, &x.s.natal, &variant, 2).await;
    let id = transfer(
        &app,
        &x.natal_op,
        (&x.s.natal, &x.s.jandu),
        &[&codes[0], &codes[1]],
    )
    .await;

    let mut held = as_api(&pool, &app, &x.jandu_op).await;
    exec(
        &mut held,
        format!("SELECT 1 FROM transfers WHERE id = '{id}' FOR UPDATE"),
    )
    .await;
    exec(
        &mut held,
        format!(
            "UPDATE units SET status = 'in_stock', store_id = '{}' WHERE code = '{}'",
            x.s.jandu, codes[0]
        ),
    )
    .await;
    let (app2, cookie, id2) = (app.clone(), x.jandu_op.clone(), id.clone());
    let completion =
        tokio::spawn(async move { complete(&app2, &cookie, &id2, Some("return")).await });
    until_blocked(&pool, &completion).await;
    held.commit().await.unwrap();

    let done = expect(&completion.await.unwrap(), StatusCode::OK);
    let mut states = unit_states(&done);
    states.sort();
    let mut expected = vec![
        (codes[0].clone(), "received".to_owned()),
        (codes[1].clone(), "returned".to_owned()),
    ];
    expected.sort();
    assert_eq!(states, expected);
    let janduis = Some(("in_stock".to_owned(), Some("Janduís".to_owned())));
    assert_eq!(
        where_is(&app, &x.jandu_op, &codes[0]).await,
        janduis,
        "received once, never returned"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_receipt_waits_for_a_completion_and_is_refused(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let code = receive(&app, &x.natal_op, &x.s.natal, &variant, 1)
        .await
        .remove(0);
    let id = transfer(&app, &x.natal_op, (&x.s.natal, &x.s.jandu), &[&code]).await;

    let mut held = as_api(&pool, &app, &x.jandu_op).await;
    exec(&mut held, format!(
        "UPDATE transfers SET status = 'completed', missing_resolution = 'return' WHERE id = '{id}'"
    )).await;
    let (app2, cookie, id2, code2) = (app.clone(), x.jandu_op.clone(), id.clone(), code.clone());
    let receipt = tokio::spawn(async move { receive_units(&app2, &cookie, &id2, &[&code2]).await });
    until_blocked(&pool, &receipt).await;
    held.commit().await.unwrap();

    let refused = receipt.await.unwrap();
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    let shown = expect(&show_transfer(&app, &x.natal_op, &id).await, StatusCode::OK);
    assert_eq!(unit_states(&shown), [(code.clone(), "returned".to_owned())]);
    let natal = Some(("in_stock".to_owned(), Some("Natal".to_owned())));
    assert_eq!(where_is(&app, &x.natal_op, &code).await, natal);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_close_waits_for_a_scan_in_flight_and_counts_it(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &x.natal_op, &x.s.natal, &variant, 2).await;
    let id = count(&app, &x.natal_op, &x.s.natal).await;

    let mut held = as_api(&pool, &app, &x.natal_op).await;
    exec(
        &mut held,
        format!(
            "INSERT INTO stock_count_scans (tenant_id, count_id, store_id, code)
         VALUES (current_tenant_id(), '{id}', '{}', '{}')",
            x.s.natal, codes[0]
        ),
    )
    .await;
    let (app2, cookie, id2) = (app.clone(), x.natal_op.clone(), id.clone());
    let closing =
        tokio::spawn(async move { close(&app2, &cookie, &id2, "write_off", false).await });
    until_blocked(&pool, &closing).await;
    held.commit().await.unwrap();

    let closed = expect(&closing.await.unwrap(), StatusCode::OK);
    assert_eq!(closed["scanned_count"], 1);
    assert_eq!(codes_in(&closed["missing"]), [codes[1].clone()]);
    let natal = Some("Natal".to_owned());
    assert_eq!(
        where_is(&app, &x.natal_op, &codes[0]).await,
        Some(("in_stock".to_owned(), natal.clone()))
    );
    assert_eq!(
        where_is(&app, &x.natal_op, &codes[1]).await,
        Some(("written_off".to_owned(), natal))
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_scan_waits_for_a_close_in_flight_and_is_refused(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let code = receive(&app, &x.natal_op, &x.s.natal, &variant, 1)
        .await
        .remove(0);
    let id = count(&app, &x.natal_op, &x.s.natal).await;

    let mut held = as_api(&pool, &app, &x.natal_op).await;
    exec(
        &mut held,
        format!(
        "UPDATE stock_counts SET status = 'closed', missing_resolution = 'keep', bring_here = false
         WHERE id = '{id}'"
    ),
    )
    .await;
    let (app2, cookie, id2, code2) = (app.clone(), x.natal_op.clone(), id.clone(), code.clone());
    let scanning = tokio::spawn(async move { scan(&app2, &cookie, &id2, &[&code2]).await });
    until_blocked(&pool, &scanning).await;
    held.commit().await.unwrap();

    let refused = scanning.await.unwrap();
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    let shown = expect(
        &get(&app, &format!("/stock/counts/{id}"), &x.natal_op).await,
        StatusCode::OK,
    );
    assert_eq!(
        (shown["scanned_count"].clone(), shown["status"].clone()),
        (0.into(), "closed".into())
    );
}

/// A write-off attempt on a unit in transit, while a receipt holds the
/// transfer: refused at once (409), never left waiting on the transfer while
/// holding the unit the receipt needs (that order would deadlock).
#[sqlx::test(migrations = "../../migrations")]
async fn a_refused_write_off_never_waits_on_a_transfer_being_received(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let code = receive(&app, &x.natal_op, &x.s.natal, &variant, 1)
        .await
        .remove(0);
    let id = transfer(&app, &x.natal_op, (&x.s.natal, &x.s.jandu), &[&code]).await;

    let mut held = as_api(&pool, &app, &x.jandu_op).await;
    exec(
        &mut held,
        format!("SELECT 1 FROM transfers WHERE id = '{id}' FOR UPDATE"),
    )
    .await;
    let (app2, cookie) = (app.clone(), x.jandu_op.clone());
    let body = write_off_body(&x.s.jandu, &[&code], "damaged");
    let attempt = tokio::spawn(async move { write_off(&app2, &cookie, body).await });
    let settled = async {
        while !attempt.is_finished() && !waiting_on_a_lock(&pool).await {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), settled)
        .await
        .unwrap();
    assert!(
        attempt.is_finished(),
        "the write-off waited on the transfer"
    );
    assert_eq!(attempt.await.unwrap().status, StatusCode::CONFLICT);
    exec(
        &mut held,
        format!(
            "UPDATE units SET status = 'in_stock', store_id = '{}' WHERE code = '{code}'",
            x.s.jandu
        ),
    )
    .await;
    held.commit().await.unwrap();
}
