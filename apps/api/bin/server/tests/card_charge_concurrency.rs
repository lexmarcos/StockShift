//! Races for a card charge over HTTP (migration 0025's lock order). A
//! transaction holds the charge's row lock as the app role; the requests
//! are seen waiting in pg_stat_activity (never guessed with sleeps); then
//! it is released and either may win. The lock held is NO KEY UPDATE, which
//! a foreign key's KEY SHARE doesn't wait for: a sale that waits took the
//! charge's lock on purpose.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::task::JoinHandle;

mod support;

use support::catalog::{expect, id_of};
use support::charges::*;
use support::client::Reply;
use support::inventory::stores;
use support::sales::{as_api, exec, post_sale, sale_body, sales_shop, unit_state, until_waiting};

const PRICE: i64 = 15990;

fn sell(app: &Router, cookie: &str, body: Value) -> JoinHandle<Reply> {
    let (app, cookie) = (app.clone(), cookie.to_owned());
    tokio::spawn(async move { post_sale(&app, &cookie, body).await })
}

/// Holds `charge`'s row (as `cookie`) until both requests wait on locks.
async fn held_race(
    pool: &PgPool,
    app: &Router,
    (cookie, charge): (&str, &str),
    make: impl FnOnce() -> [JoinHandle<Reply>; 2],
) -> [Reply; 2] {
    let mut held = as_api(pool, app, cookie).await;
    let lock = format!("SELECT 1 FROM card_charges WHERE id = '{charge}' FOR NO KEY UPDATE");
    exec(&mut held, lock).await;
    let [a, b] = make();
    until_waiting(pool, 2).await;
    held.rollback().await.unwrap();
    [a.await.unwrap(), b.await.unwrap()]
}

/// Which of the two won (its status in `won`); the other got a 409.
fn winner(replies: &[Reply; 2], won: [StatusCode; 2]) -> usize {
    let wins = [replies[0].status == won[0], replies[1].status == won[1]];
    assert!(
        wins[0] != wins[1],
        "{} / {}",
        replies[0].body,
        replies[1].body
    );
    let first = usize::from(wins[1]);
    assert_eq!(
        replies[1 - first].status,
        StatusCode::CONFLICT,
        "{}",
        replies[1 - first].body
    );
    first
}

/// Selling with the charge against undoing its approval (`decision`, which
/// leaves it `undone`).
async fn a_sale_races(pool: PgPool, decision: &'static str, undone: &str) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 1).await;
    let (seller, natal) = (shop.x.s.shop.seller.clone(), shop.x.s.natal.as_str());
    let code = &shop.natal_codes[0];
    let charge = approved_charge(&app, &seller, natal, PRICE).await;
    let body = sale_body(natal, &[code], json!([pay_with(&charge, PRICE)]));
    let replies = held_race(&pool, &app, (&seller, &charge), || {
        let (b, who, id) = (app.clone(), seller.clone(), charge.clone());
        [
            sell(&app, &seller, body),
            tokio::spawn(async move { decide(&b, &who, &id, decision).await }),
        ]
    })
    .await;
    let shown = expect(&show_charge(&app, &seller, &charge).await, StatusCode::OK);
    let unit = unit_state(&app, &seller, code).await.0;
    let sold = winner(&replies, [StatusCode::CREATED, StatusCode::OK]) == 0;
    let (says, status, stock) = if sold {
        let sale = id_of(&replies[0].json());
        assert_eq!(shown["sale_id"], json!(sale));
        let says = format!("can't be {undone}: it paid sale {sale}");
        (says, "approved", "sold")
    } else {
        assert_eq!(shown["sale_id"], Value::Null);
        (format!("it was {undone}"), undone, "in_stock")
    };
    let lost = &replies[usize::from(sold)];
    assert!(lost.body.contains(&says), "{}", lost.body);
    assert_eq!((&shown["status"], unit.as_str()), (&json!(status), stock));
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_and_a_refund_of_its_charge_queue_and_one_wins(pool: PgPool) {
    a_sale_races(pool, "refund", "refunded").await;
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_and_a_decline_of_its_charge_queue_and_one_wins(pool: PgPool) {
    a_sale_races(pool, "decline", "declined").await;
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_sales_of_one_charge_queue_and_one_is_paid(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let (seller, natal) = (shop.x.s.shop.seller.clone(), shop.x.s.natal.as_str());
    let charge = approved_charge(&app, &seller, natal, PRICE).await;
    let replies = held_race(&pool, &app, (&seller, &charge), || {
        [0, 1].map(|n| {
            let rows = json!([pay_with(&charge, PRICE)]);
            sell(
                &app,
                &seller,
                sale_body(natal, &[&shop.natal_codes[n]], rows),
            )
        })
    })
    .await;
    let won = winner(&replies, [StatusCode::CREATED; 2]);
    let sale = id_of(&replies[won].json());
    let says = format!("it already paid sale {sale}");
    assert!(
        replies[1 - won].body.contains(&says),
        "{}",
        replies[1 - won].body
    );
    let left = unit_state(&app, &seller, &shop.natal_codes[1 - won]).await;
    assert_eq!(left.0, "in_stock", "the refused sale sold nothing");
}

/// Two sales naming the same two charges in opposite orders: both lock
/// them in id order, so they queue on the first. The held one is the
/// highest: a sale locking in its own order would take the other first in
/// one of them, and each would then wait for the other.
#[sqlx::test(migrations = "../../migrations")]
async fn sales_sharing_two_charges_dont_deadlock(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let (seller, natal) = (shop.x.s.shop.seller.clone(), shop.x.s.natal.as_str());
    let (low, high) = (
        approved_charge(&app, &seller, natal, 10000).await,
        approved_charge(&app, &seller, natal, 5990).await,
    );
    assert!(low < high, "v7 ids: the first made is the lowest");
    let rows = [pay_with(&low, 10000), pay_with(&high, 5990)];
    let opposite = [json!([rows[0], rows[1]]), json!([rows[1], rows[0]])];
    let replies = held_race(&pool, &app, (&seller, &high), || {
        let mut codes = shop.natal_codes.iter();
        opposite.map(|rows| {
            sell(
                &app,
                &seller,
                sale_body(natal, &[codes.next().unwrap()], rows),
            )
        })
    })
    .await;
    winner(&replies, [StatusCode::CREATED; 2]);
}

/// The same charge asked for twice at once (a retry while the first is in
/// flight): the second waits on the key, then gets the first's charge.
#[sqlx::test(migrations = "../../migrations")]
async fn a_charge_retried_in_flight_is_made_once(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = stores(&app, "acme").await;
    let (seller, natal) = (x.shop.seller.clone(), x.natal.as_str());
    let body = charge_body(natal, 5000);
    let mut first = as_api(&pool, &app, &seller).await;
    let insert = format!(
        "INSERT INTO card_charges (id, tenant_id, store_id, idempotency_key, order_ref, method,
                                   amount_cents, installments, created_at)
         VALUES (uuidv7(), current_tenant_id(), '{natal}', '{}', 'ss-2222222222222222222',
                 'credit_card', 5000, 1, now())",
        body["idempotency_key"].as_str().unwrap()
    );
    exec(&mut first, insert).await;
    let (a, cookie) = (app.clone(), seller.clone());
    let second = tokio::spawn(async move { post_charge(&a, &cookie, body).await });
    until_waiting(&pool, 1).await;
    first.commit().await.unwrap();
    let replayed = expect(&second.await.unwrap(), StatusCode::OK);
    assert_eq!(replayed["order_ref"], "ss-2222222222222222222");
}
