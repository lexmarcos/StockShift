//! Races for a payment link and its units over HTTP (migration 0027's lock
//! order). A transaction holds the contested row as the app role; both
//! requests are seen waiting in pg_stat_activity (never guessed with
//! sleeps); then it is released and either may win. Whichever does: no
//! deadlock (no 500), each unit sold once, and money confirmed is never
//! lost.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Duration;
use tokio::task::JoinHandle;

mod support;

use support::catalog::{expect, id_of};
use support::client::Reply;
use support::inventory::{write_off, write_off_body};
use support::links::*;
use support::moves::{close, count};
use support::sales::{
    as_api, exec, pay, post_sale, sale_body, scan_for_sale, unit_state, until_waiting,
};
use support::team::get;

/// Past the reservation of a link made at `t0`.
const LATE: Duration = Duration::days(2);

/// Runs `sql` (a row lock) as the seller, holding it until both requests
/// wait on locks; their answers once released.
async fn held_race(
    x: &LinkShop,
    sql: String,
    make: impl FnOnce() -> [JoinHandle<Reply>; 2],
) -> [Reply; 2] {
    let app = x.app(Duration::ZERO);
    let mut held = as_api(&x.pool, &app, &x.shop.x.s.shop.owner).await;
    exec(&mut held, sql).await;
    let [a, b] = make();
    until_waiting(&x.pool, 2).await;
    held.rollback().await.unwrap();
    [a.await.unwrap(), b.await.unwrap()]
}

fn lock_link(id: &str) -> String {
    format!("SELECT 1 FROM payment_links WHERE id = '{id}' FOR UPDATE")
}

/// The lowest code among `units`: what every document locks first.
fn lock_first(x: &LinkShop, units: &[usize]) -> String {
    let first = units.iter().map(|n| x.code(*n)).min().unwrap();
    format!("SELECT 1 FROM units WHERE code = '{first}' FOR NO KEY UPDATE")
}

fn confirming(app: &Router, who: &str, id: &str) -> JoinHandle<Reply> {
    let (app, who, id) = (app.clone(), who.to_owned(), id.to_owned());
    tokio::spawn(async move { confirm(&app, &who, &id, "pix").await })
}

fn acting(app: &Router, who: &str, id: &str, what: &'static str) -> JoinHandle<Reply> {
    let (app, who, id) = (app.clone(), who.to_owned(), id.to_owned());
    tokio::spawn(async move { act_on(&app, &who, &id, what).await })
}

fn linking(app: &Router, who: &str, body: Value) -> JoinHandle<Reply> {
    let (app, who) = (app.clone(), who.to_owned());
    tokio::spawn(async move { post_link(&app, &who, body).await })
}

fn selling(app: &Router, who: &str, body: Value) -> JoinHandle<Reply> {
    let (app, who) = (app.clone(), who.to_owned());
    tokio::spawn(async move { post_sale(&app, &who, body).await })
}

async fn sales_made(app: &Router, who: &str) -> usize {
    let sales = expect(&get(app, "/sales", who).await, StatusCode::OK);
    sales["items"].as_array().unwrap().len()
}

/// Which of two 201s won; the other is a 409.
fn one_created(replies: &[Reply; 2]) -> usize {
    let won = usize::from(replies[1].status == StatusCode::CREATED);
    assert_eq!(
        replies[won].status,
        StatusCode::CREATED,
        "{}",
        replies[won].body
    );
    assert_eq!(
        replies[1 - won].status,
        StatusCode::CONFLICT,
        "{}",
        replies[1 - won].body
    );
    won
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_confirmations_make_one_sale(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(Duration::HOUR);
    let id = id_of(&x.link(&[0, 1]).await);
    let replies = held_race(&x, lock_link(&id), || {
        [0, 1].map(|_| confirming(&app, x.seller(), &id))
    })
    .await;
    let [a, b] = replies.map(|reply| expect(&reply, StatusCode::OK));
    assert_eq!(a["status"], "sold");
    assert_eq!(a, b);
    assert_eq!(sales_made(&app, x.seller()).await, 1);
}

/// Either order ends with the money accounted for: the confirmation first
/// makes the sale and refuses the other; given up first, it turns paid.
#[sqlx::test(migrations = "../../migrations")]
async fn a_confirmation_and_a_giving_up_never_lose_the_money(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let app = x.app(Duration::HOUR);
    let id = id_of(&x.link(&[0]).await);
    let [confirmed, given_up] = held_race(&x, lock_link(&id), || {
        [
            confirming(&app, x.seller(), &id),
            acting(&app, x.seller(), &id, "give-up"),
        ]
    })
    .await;
    let confirmed = expect(&confirmed, StatusCode::OK);
    let shown = expect(&show_link(&app, x.seller(), &id).await, StatusCode::OK);
    if given_up.status == StatusCode::OK {
        assert_eq!(confirmed["unsold"]["reason"], "given_up");
        assert_eq!(shown["status"], "paid");
    } else {
        let says = format!("payment link {id} can't be cancelled: it already made a sale");
        assert_eq!(refused(&given_up, StatusCode::CONFLICT), says);
        assert_eq!(shown["status"], "sold");
    }
}

/// The units in opposite orders: both lock them by code, so they queue.
#[sqlx::test(migrations = "../../migrations")]
async fn a_link_and_a_sale_of_the_same_units_queue_and_one_wins(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(Duration::ZERO);
    let total = json!([pay("pix", 2 * PRICE)]);
    let sale = sale_body(x.natal(), &[x.code(1), x.code(0)], total);
    let replies = held_race(&x, lock_first(&x, &[0, 1]), || {
        [
            linking(&app, x.seller(), x.body(&[0, 1])),
            selling(&app, x.seller(), sale),
        ]
    })
    .await;
    let linked = one_created(&replies) == 0;
    let lost = refused(&replies[usize::from(linked)], StatusCode::CONFLICT);
    let why = match linked {
        true => "reserved by a payment link until 2026-03-11T15:10:00Z",
        false => "already sold",
    };
    assert!(lost.ends_with(why), "{lost}");
    assert_eq!(sales_made(&app, x.seller()).await, usize::from(!linked));
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_link_and_a_write_off_of_the_same_units_queue_and_one_wins(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(Duration::ZERO);
    let off = write_off_body(x.natal(), &[x.code(1), x.code(0)], "damaged");
    let replies = held_race(&x, lock_first(&x, &[0, 1]), || {
        let (b, operator) = (app.clone(), x.shop.x.s.shop.operator.clone());
        [
            linking(&app, x.seller(), x.body(&[0, 1])),
            tokio::spawn(async move { write_off(&b, &operator, off).await }),
        ]
    })
    .await;
    let linked = one_created(&replies) == 0;
    let expected = if linked { "in_stock" } else { "written_off" };
    assert_eq!(unit_state(&app, x.seller(), x.code(0)).await.0, expected);
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_links_of_one_unit_queue_and_one_is_made(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let app = x.app(Duration::ZERO);
    let replies = held_race(&x, lock_first(&x, &[0, 1]), || {
        let shared = [x.body(&[0, 1, 2]), x.body(&[1, 0])];
        shared.map(|body| linking(&app, x.seller(), body))
    })
    .await;
    let won = one_created(&replies);
    let lost = refused(&replies[1 - won], StatusCode::CONFLICT);
    assert!(lost.contains("reserved by a payment link"), "{lost}");
    assert_eq!(x.gateway.orders().len(), 1, "nobody is asked to pay twice");
}

/// The same request twice at once: the second waits on the units, then
/// finds the first's link.
#[sqlx::test(migrations = "../../migrations")]
async fn a_link_retried_in_flight_is_made_once(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let app = x.app(Duration::ZERO);
    let body = x.body(&[0]);
    let replies = held_race(&x, lock_first(&x, &[0]), || {
        [body.clone(), body].map(|body| linking(&app, x.seller(), body))
    })
    .await;
    let mut statuses = replies.each_ref().map(|reply| reply.status);
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CREATED]);
    let [a, b] = replies.map(|reply| reply.json());
    // Both may have asked for the address, with one order; one is kept.
    assert_eq!((&a["id"], a["url"].is_null()), (&b["id"], false));
    let orders = x.gateway.orders();
    assert!(orders.iter().all(|order| *order == orders[0]));
    let shown = expect(
        &show_link(&app, x.seller(), &id_of(&a)).await,
        StatusCode::OK,
    );
    assert!([&a["url"], &b["url"]].contains(&&shown["url"]));
}

/// After the deadline anyone may sell the units; the confirmation holds the
/// link and waits for them.
#[sqlx::test(migrations = "../../migrations")]
async fn a_late_confirmation_and_a_sale_queue_on_the_units(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(LATE);
    let id = id_of(&x.link(&[0, 1]).await);
    let total = json!([pay("pix", 2 * PRICE)]);
    let sale = sale_body(x.natal(), &[x.code(1), x.code(0)], total);
    let [confirmed, sold] = held_race(&x, lock_first(&x, &[0, 1]), || {
        [
            confirming(&app, x.seller(), &id),
            selling(&app, x.seller(), sale),
        ]
    })
    .await;
    let confirmed = expect(&confirmed, StatusCode::OK);
    let expected = match sold.status {
        StatusCode::CREATED => "paid",
        _ => "sold",
    };
    assert_eq!(confirmed["status"], expected, "{}", sold.body);
    if expected == "sold" {
        assert!(refused(&sold, StatusCode::CONFLICT).ends_with("already sold"));
    }
    assert_eq!(sales_made(&app, x.seller()).await, 1);
}

/// A late confirmation, and a new link of the same units.
#[sqlx::test(migrations = "../../migrations")]
async fn a_late_confirmation_and_a_new_link_queue_on_the_units(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(LATE);
    let id = id_of(&x.link(&[0, 1]).await);
    let [confirmed, linked] = held_race(&x, lock_first(&x, &[0, 1]), || {
        [
            confirming(&app, x.seller(), &id),
            linking(&app, x.seller(), x.body(&[1, 0])),
        ]
    })
    .await;
    let confirmed = expect(&confirmed, StatusCode::OK);
    let expected = match linked.status {
        StatusCode::CREATED => "paid",
        _ => "sold",
    };
    assert_eq!(confirmed["status"], expected, "{}", linked.body);
}

/// A closing counts its units in one go and the confirmation sells two: by
/// code both, so they queue. The closing writes off what is left.
#[sqlx::test(migrations = "../../migrations")]
async fn a_late_confirmation_and_a_count_closing_queue(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let (app, operator) = (x.app(LATE), x.shop.x.s.shop.operator.clone());
    let id = id_of(&x.link(&[0, 1]).await);
    let here = count(&app, &operator, x.natal()).await;
    let [confirmed, closed] = held_race(&x, lock_first(&x, &[0, 1]), || {
        let (b, who) = (app.clone(), operator.clone());
        [
            confirming(&app, x.seller(), &id),
            tokio::spawn(async move { close(&b, &who, &here, "write_off", false).await }),
        ]
    })
    .await;
    expect(&closed, StatusCode::OK);
    let confirmed = expect(&confirmed, StatusCode::OK);
    let state = unit_state(&app, &operator, x.code(0)).await.0;
    let expected = match confirmed["status"].as_str() {
        Some("sold") => "sold",
        _ => "written_off",
    };
    assert_eq!(state, expected);
    let scanned = scan_for_sale(&app, x.seller(), x.natal(), x.code(1)).await;
    assert_eq!(expect(&scanned, StatusCode::OK)["sellable"], false);
}
