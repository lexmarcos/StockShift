//! Races on one customer's fiado (migration 0024's lock order): two
//! payments, and a payment against the sale's cancellation. A transaction
//! holds the customer's lock (`sales_lock_customer`) as the app role; both
//! requests are seen waiting in pg_stat_activity (never guessed with
//! sleeps); then it is released and either may win. Whichever does, the
//! loser is a 422 that names what is left, and no money is counted twice.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgPool;
use time::Month;
use tokio::task::JoinHandle;

mod support;

use support::catalog::{expect, id_of};
use support::client::Reply;
use support::fiado::{account, pay_customer, payment_body, sell_on_fiado};
use support::inventory::{app_at, utc};
use support::sales::{as_api, cancel, customer_id, exec, pay, sales_shop, until_waiting};

/// Holds `customer`'s lock (as `cookie`), starts both requests, waits until
/// both queue on locks, releases it and returns both replies.
async fn held_race(
    pool: &PgPool,
    app: &Router,
    (cookie, customer): (&str, &str),
    make: impl FnOnce() -> [JoinHandle<Reply>; 2],
) -> [Reply; 2] {
    let mut held = as_api(pool, app, cookie).await;
    exec(
        &mut held,
        format!("SELECT sales_lock_customer('{customer}')"),
    )
    .await;
    let [a, b] = make();
    until_waiting(pool, 2).await;
    held.rollback().await.unwrap();
    [a.await.unwrap(), b.await.unwrap()]
}

/// Maria owes 100,00 in one installment; two payments of 60,00 race: one
/// is received, the other is refused naming the 40,00 left.
#[sqlx::test(migrations = "../../migrations")]
async fn two_payments_of_one_customer_queue_and_never_settle_twice(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let code = shop.natal_codes[0].as_str();
    sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[code]),
        &maria,
        (10000, 1, "2027-01-10"),
    )
    .await;
    let (a, b) = (app.clone(), app.clone());
    let (seller, manager) = (s.shop.seller.clone(), s.shop.manager.clone());
    let (first, second) = (
        payment_body(&s.natal, "pix", 6000),
        payment_body(&s.natal, "cash", 6000),
    );
    let (m1, m2) = (maria.clone(), maria.clone());
    let replies = held_race(&pool, &app, (&s.shop.seller, &maria), || {
        [
            tokio::spawn(async move { pay_customer(&a, &seller, &m1, first).await }),
            tokio::spawn(async move { pay_customer(&b, &manager, &m2, second).await }),
        ]
    })
    .await;
    let won: Vec<bool> = replies
        .iter()
        .map(|r| r.status == StatusCode::CREATED)
        .collect();
    assert!(
        won[0] != won[1],
        "{} / {}",
        replies[0].body,
        replies[1].body
    );
    let lost = replies
        .iter()
        .find(|r| r.status != StatusCode::CREATED)
        .unwrap();
    assert_eq!(
        lost.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        lost.body
    );
    assert!(
        lost.body.contains("6000 cents is more than the 4000 cents"),
        "the loser read what the winner left: {}",
        lost.body
    );
    let mine = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    assert_eq!(mine["balance_cents"], 4000);
}

/// A payment racing the cancellation of the sale it would settle: either
/// the payment is received first (and the cancellation, refunding only
/// the pix part, is refused: the money received grew), or the sale is
/// cancelled first (and the payment finds nothing owed).
#[sqlx::test(migrations = "../../migrations")]
async fn a_payment_and_the_sales_cancellation_queue_and_one_wins(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let code = shop.natal_codes[0].as_str();
    let sale = sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[code]),
        &maria,
        (10000, 2, "2027-01-10"),
    )
    .await;
    let id = id_of(&sale);
    let (a, b) = (app.clone(), app.clone());
    let (seller, manager) = (s.shop.seller.clone(), s.shop.manager.clone());
    let body = payment_body(&s.natal, "pix", 3000);
    let m = maria.clone();
    let replies = held_race(&pool, &app, (&s.shop.seller, &maria), || {
        [
            tokio::spawn(async move { pay_customer(&a, &seller, &m, body).await }),
            tokio::spawn(async move { cancel(&b, &manager, &id, json!([pay("pix", 5990)])).await }),
        ]
    })
    .await;
    let [payment, cancelled] = replies;
    let paid_first = payment.status == StatusCode::CREATED;
    let cancelled_first = cancelled.status == StatusCode::OK;
    assert!(
        paid_first != cancelled_first,
        "{} / {}",
        payment.body,
        cancelled.body
    );
    let lost = if paid_first { &cancelled } else { &payment };
    assert_eq!(
        lost.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        lost.body
    );
    let says = if paid_first {
        "refunds add up to 5990 cents but 8990 cents were received"
    } else {
        "3000 cents is more than the 0 cents"
    };
    assert!(lost.body.contains(says), "{}", lost.body);
    let mine = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    let owed = if paid_first { 7000 } else { 0 };
    assert_eq!(mine["balance_cents"], owed);
}

/// The same payment sent twice at once (a retry while the first is still
/// in flight): the second waits on the first's key, then replays it. The
/// balance goes down once.
#[sqlx::test(migrations = "../../migrations")]
async fn the_same_payment_twice_at_once_is_received_once(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let code = shop.natal_codes[0].as_str();
    sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[code]),
        &maria,
        (10000, 1, "2027-01-10"),
    )
    .await;
    let body = payment_body(&s.natal, "pix", 3000);
    let (a, b, seller) = (app.clone(), app.clone(), s.shop.seller.clone());
    let (first, second) = (body.clone(), body);
    let (m1, m2, c2) = (maria.clone(), maria.clone(), seller.clone());
    let replies = held_race(&pool, &app, (&s.shop.seller, &maria), || {
        [
            tokio::spawn(async move { pay_customer(&a, &seller, &m1, first).await }),
            tokio::spawn(async move { pay_customer(&b, &c2, &m2, second).await }),
        ]
    })
    .await;
    let mut statuses: Vec<StatusCode> = replies.iter().map(|r| r.status).collect();
    statuses.sort();
    assert_eq!(
        statuses,
        [StatusCode::OK, StatusCode::CREATED],
        "{} / {}",
        replies[0].body,
        replies[1].body
    );
    assert_eq!(replies[0].json()["id"], replies[1].json()["id"]);
    let mine = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    assert_eq!(mine["balance_cents"], 7000);
    assert_eq!(mine["payments"].as_array().unwrap().len(), 1);
}
