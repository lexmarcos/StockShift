//! A sale racing a write-off, a transfer, a count closing, a cancellation,
//! and two cancellations of one sale (migrations 0021–0022: lock order). One
//! transaction holds the contested row lock as the app role; both requests
//! are seen waiting in pg_stat_activity (never guessed with sleeps); then
//! the lock is released and either may win. Whichever does: no deadlock
//! (no 500), each unit moved once, and the loser refused with a 409.
//!
//! The two units are asked for in opposite orders by the two requests:
//! both lock in code order, so they queue on the first instead of each
//! holding one and waiting for the other.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgPool;
use tokio::task::JoinHandle;

mod support;

use support::catalog::{expect, id_of};
use support::client::Reply;
use support::inventory::{write_off, write_off_body};
use support::moves::{close, count, send_transfer, transfer_body};
use support::sales::{
    Shop, as_api, cancel, exec, pay, post_sale, sale_body, sales_shop, sell, unit_state,
    until_waiting,
};

/// Two units in stock in Natal, lowest code first.
fn pair(shop: &Shop) -> (String, String) {
    let mut codes = shop.natal_codes.clone();
    codes.sort();
    (codes[0].clone(), codes[1].clone())
}

fn spawn<F>(work: F) -> JoinHandle<Reply>
where
    F: std::future::Future<Output = Reply> + Send + 'static,
{
    tokio::spawn(work)
}

/// One request won (`won` status), the other was refused with a 409.
fn one_wins(replies: &[Reply; 2], won: [StatusCode; 2]) -> [bool; 2] {
    for (reply, ok) in replies.iter().zip(won) {
        assert!(
            reply.status == ok || reply.status == StatusCode::CONFLICT,
            "{} {}",
            reply.status,
            reply.body
        );
    }
    let wins = [replies[0].status == won[0], replies[1].status == won[1]];
    assert!(
        wins[0] != wins[1],
        "exactly one wins: {} / {}",
        replies[0].body,
        replies[1].body
    );
    wins
}

/// Holds `code`'s row lock (as `cookie`), starts the requests, waits until
/// both queue on locks, releases it and returns both replies.
async fn held_race(
    pool: &PgPool,
    app: &Router,
    (cookie, code): (&str, &str),
    make: impl FnOnce() -> [JoinHandle<Reply>; 2],
) -> [Reply; 2] {
    let mut held = as_api(pool, app, cookie).await;
    exec(
        &mut held,
        format!("SELECT 1 FROM units WHERE code = '{code}' FOR UPDATE"),
    )
    .await;
    let [a, b] = make();
    until_waiting(pool, 2).await;
    held.rollback().await.unwrap();
    [a.await.unwrap(), b.await.unwrap()]
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_and_a_write_off_of_the_same_units_queue_and_one_wins(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let (low, high) = pair(&shop);
    let sale = sale_body(&s.natal, &[&high, &low], json!([pay("pix", 31980)]));
    let off = write_off_body(&s.natal, &[&low, &high], "damaged");
    let (a, b, seller, operator) = (
        app.clone(),
        app.clone(),
        s.shop.seller.clone(),
        s.shop.operator.clone(),
    );
    let replies = held_race(&pool, &app, (&s.shop.operator, &low), || {
        [
            spawn(async move { post_sale(&a, &seller, sale).await }),
            spawn(async move { write_off(&b, &operator, off).await }),
        ]
    })
    .await;
    let [sold, _] = one_wins(&replies, [StatusCode::CREATED, StatusCode::CREATED]);
    let expected = if sold {
        ("sold", "sold")
    } else {
        ("written_off", "written_off")
    };
    for code in [&low, &high] {
        let state = unit_state(&app, &s.shop.operator, code).await;
        assert_eq!((state.0.as_str(), state.1.as_str()), expected, "{code}");
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_and_a_transfer_of_the_same_units_queue_and_one_wins(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let (low, high) = pair(&shop);
    let sale = sale_body(&s.natal, &[&high, &low], json!([pay("pix", 31980)]));
    let send = transfer_body(&s.natal, &s.jandu, &[&low, &high]);
    let (a, b, seller, operator) = (
        app.clone(),
        app.clone(),
        s.shop.seller.clone(),
        s.shop.operator.clone(),
    );
    let replies = held_race(&pool, &app, (&s.shop.operator, &low), || {
        [
            spawn(async move { post_sale(&a, &seller, sale).await }),
            spawn(async move { send_transfer(&b, &operator, send).await }),
        ]
    })
    .await;
    let [sold, _] = one_wins(&replies, [StatusCode::CREATED, StatusCode::CREATED]);
    let expected = if sold {
        ("sold", "sold")
    } else {
        ("in_transit", "transferred_out")
    };
    for code in [&low, &high] {
        let state = unit_state(&app, &s.shop.operator, code).await;
        assert_eq!((state.0.as_str(), state.1.as_str()), expected, "{code}");
    }
}

/// Closing a count that writes off what's missing: the units it would
/// write off are the ones being sold. The close always succeeds; what it
/// writes off is whatever the sale didn't take.
#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_and_a_count_closing_queue_and_nothing_moves_twice(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let (low, high) = pair(&shop);
    let id = count(&app, &s.shop.operator, &s.natal).await;
    let sale = sale_body(&s.natal, &[&high, &low], json!([pay("pix", 31980)]));
    let (a, b, seller, operator) = (
        app.clone(),
        app.clone(),
        s.shop.seller.clone(),
        s.shop.operator.clone(),
    );
    let replies = held_race(&pool, &app, (&s.shop.operator, &low), || {
        [
            spawn(async move { post_sale(&a, &seller, sale).await }),
            spawn(async move { close(&b, &operator, &id, "write_off", false).await }),
        ]
    })
    .await;
    assert_eq!(replies[1].status, StatusCode::OK, "{}", replies[1].body);
    assert!(
        [StatusCode::CREATED, StatusCode::CONFLICT].contains(&replies[0].status),
        "{}",
        replies[0].body
    );
    let expected = if replies[0].status == StatusCode::CREATED {
        ("sold", "sold")
    } else {
        ("written_off", "written_off")
    };
    for code in [&low, &high] {
        let state = unit_state(&app, &s.shop.operator, code).await;
        assert_eq!((state.0.as_str(), state.1.as_str()), expected, "{code}");
    }
}

/// A count in Janduís that scanned two Natal units and brings them over,
/// racing a sale of the same units in Natal: the bring-here move locks in
/// code order too (0022), so they queue; either the units are sold (and
/// stay in Natal) or moved (and the sale is refused).
#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_and_a_count_bringing_its_units_over_queue(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let (low, high) = pair(&shop);
    let id = count(&app, &s.shop.operator, &s.jandu).await;
    let scanned = support::moves::scan(&app, &s.shop.operator, &id, &[&high, &low]).await;
    assert_eq!(scanned.status, StatusCode::OK, "{}", scanned.body);
    let sale = sale_body(&s.natal, &[&high, &low], json!([pay("pix", 31980)]));
    // The owner sells: she sees both stores, so units moved away are "in
    // another store" (409), not unknown.
    let (a, b, owner, operator) = (
        app.clone(),
        app.clone(),
        s.shop.owner.clone(),
        s.shop.operator.clone(),
    );
    let replies = held_race(&pool, &app, (&s.shop.operator, &low), || {
        [
            spawn(async move { post_sale(&a, &owner, sale).await }),
            spawn(async move { close(&b, &operator, &id, "keep", true).await }),
        ]
    })
    .await;
    assert_eq!(replies[1].status, StatusCode::OK, "{}", replies[1].body);
    let expected = match replies[0].status {
        StatusCode::CREATED => ("sold", "sold"),
        StatusCode::CONFLICT => ("in_stock", "count_adjusted"),
        other => panic!("{other} {}", replies[0].body),
    };
    for code in [&low, &high] {
        let state = unit_state(&app, &s.shop.operator, code).await;
        assert_eq!((state.0.as_str(), state.1.as_str()), expected, "{code}");
    }
}

/// What makes the race above safe: a count bringing units over locks them
/// in code order before moving any (0022). While another transaction holds
/// the lowest code, the closing waits on it holding none of the others. Six
/// units scanned highest first, so a move in any other order would hold some
/// higher one by then. The held lock is NO KEY UPDATE: closing first takes
/// KEY SHARE on every unit it lists (its lines' FK), which FOR UPDATE would
/// block before the move is reached.
#[sqlx::test(migrations = "../../migrations")]
async fn bringing_units_over_locks_them_in_code_order(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 6).await;
    let s = &shop.x.s;
    let mut codes = shop.natal_codes.clone();
    codes.sort();
    let id = count(&app, &s.shop.operator, &s.jandu).await;
    for code in codes.iter().rev() {
        let scanned = support::moves::scan(&app, &s.shop.operator, &id, &[code]).await;
        assert_eq!(scanned.status, StatusCode::OK, "{}", scanned.body);
    }
    let lock = |code: &str, how: &str| format!("SELECT 1 FROM units WHERE code = '{code}' {how}");
    let mut held = as_api(&pool, &app, &s.shop.operator).await;
    exec(&mut held, lock(&codes[0], "FOR NO KEY UPDATE")).await;
    let (b, operator) = (app.clone(), s.shop.operator.clone());
    let closing = spawn(async move { close(&b, &operator, &id, "keep", true).await });
    until_waiting(&pool, 1).await;
    let mut probe = as_api(&pool, &app, &s.shop.operator).await;
    for code in &codes[1..] {
        exec(&mut probe, lock(code, "FOR NO KEY UPDATE NOWAIT")).await;
    }
    probe.rollback().await.unwrap();
    held.rollback().await.unwrap();
    let closed = closing.await.unwrap();
    assert_eq!(closed.status, StatusCode::OK, "{}", closed.body);
}

/// Cancelling locks the sale and then its units; a new sale of one of those
/// units waits on the unit. Either it goes first (refused: still sold) or
/// after (sold again, from the stock the cancellation gave back).
#[sqlx::test(migrations = "../../migrations")]
async fn a_cancellation_and_a_new_sale_of_its_unit_queue(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let code = shop.natal_codes[0].clone();
    let first = id_of(&sell(&app, &s.shop.seller, &s.natal, &[&code]).await);
    let again = sale_body(&s.natal, &[&code], json!([pay("pix", 15990)]));
    let (a, b, seller, manager) = (
        app.clone(),
        app.clone(),
        s.shop.seller.clone(),
        s.shop.manager.clone(),
    );
    let id = first.clone();
    let replies = held_race(&pool, &app, (&s.shop.operator, &code), || {
        [
            spawn(async move { post_sale(&a, &seller, again).await }),
            spawn(async move { cancel(&b, &manager, &id, json!([pay("pix", 15990)])).await }),
        ]
    })
    .await;
    assert_eq!(replies[1].status, StatusCode::OK, "{}", replies[1].body);
    let state = unit_state(&app, &s.shop.operator, &code).await;
    match replies[0].status {
        StatusCode::CREATED => assert_eq!(state, ("sold".into(), "sold".into())),
        StatusCode::CONFLICT => assert_eq!(state, ("in_stock".into(), "returned".into())),
        other => panic!("{other} {}", replies[0].body),
    }
}

/// Two cancellations of one sale: the second waits on the sale row, then
/// is refused; the refunds are recorded once.
#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_is_cancelled_once(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let sale = id_of(&sell(&app, &s.shop.seller, &s.natal, &[&shop.natal_codes[0]]).await);
    let mut held = as_api(&pool, &app, &s.shop.manager).await;
    exec(
        &mut held,
        format!("SELECT 1 FROM sales WHERE id = '{sale}' FOR UPDATE"),
    )
    .await;
    let tasks = [0, 1].map(|_| {
        let (app, manager, sale) = (app.clone(), s.shop.manager.clone(), sale.clone());
        spawn(async move { cancel(&app, &manager, &sale, json!([pay("cash", 15990)])).await })
    });
    until_waiting(&pool, 2).await;
    held.rollback().await.unwrap();
    let [a, b] = tasks;
    let replies = [a.await.unwrap(), b.await.unwrap()];
    one_wins(&replies, [StatusCode::OK, StatusCode::OK]);
    let shown = expect(
        &support::sales::show_sale(&app, &s.shop.manager, &sale).await,
        StatusCode::OK,
    );
    assert_eq!(
        shown["cancellation"]["refunds"],
        json!([pay("cash", 15990)])
    );
}
