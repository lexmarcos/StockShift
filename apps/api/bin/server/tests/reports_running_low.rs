//! `GET /reports/running-low` on 2027-03-10: what sold in the last 60 days
//! (January 10 on) against what each store has left, worked out by hand.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Month;

mod support;

use support::catalog::{act, expect};
use support::inventory::{Stores, app_at, create_store, product_variant, stores, utc};
use support::moves::transfer;
use support::reports::{receive_at, report, sell_on};
use support::sales::{cancel, pay};

const CENTS: i64 = 1000;

struct Counter {
    app: Router,
    s: Stores,
}

impl Counter {
    async fn variant(&self, name: &str) -> String {
        product_variant(&self.app, &self.s.shop.owner, name, CENTS).await
    }

    async fn units(
        &self,
        (store, variant): (&str, &str),
        quantity: i64,
        expires_on: Option<&str>,
    ) -> Vec<String> {
        let owner = &self.s.shop.owner;
        receive_at(
            &self.app,
            owner,
            (store, variant),
            (quantity, 400),
            expires_on,
        )
        .await
    }

    /// One sale of `codes` on `day`; returns its id.
    async fn sell(&self, store: &str, codes: &[String], day: &str) -> String {
        let codes: Vec<&str> = codes.iter().map(String::as_str).collect();
        let total = CENTS * i64::try_from(codes.len()).unwrap();
        sell_on(&self.app, &self.s.shop.owner, (store, &codes), total, day).await
    }

    async fn report(&self, cookie: &str, query: &str) -> Value {
        report(&self.app, cookie, &format!("/reports/running-low?{query}")).await
    }
}

/// [product, store, sold, available, incoming] per item.
fn rows(report: &Value) -> Vec<Value> {
    let row = |item: &Value| {
        json!([
            item["variant"]["product"]["name"],
            item["store"]["name"],
            item["sold_units"],
            item["available_units"],
            item["incoming_units"],
        ])
    };
    report["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(row)
        .collect()
}

async fn counter(pool: PgPool) -> Counter {
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let s = stores(&app, "acme").await;
    Counter { app, s }
}

#[sqlx::test(migrations = "../../migrations")]
async fn what_sells_faster_than_it_is_left_comes_most_urgent_first(pool: PgPool) {
    let x = counter(pool).await;
    let (natal, jandu) = (x.s.natal.as_str(), x.s.jandu.as_str());
    // Asad: 2 sold in the window (its first day and today), 1 left. One sold
    // the day before the window and one sale cancelled don't count.
    let asad = x.variant("Asad").await;
    let units = x.units((natal, &asad), 4, None).await;
    x.sell(natal, &units[..1], "2027-01-09").await;
    x.sell(natal, &units[1..2], "2027-01-10").await;
    x.sell(natal, &units[2..3], "2027-03-10").await;
    let undone = x.sell(natal, &units[3..], "2027-03-01").await;
    let refund = json!([pay("pix", CENTS)]);
    let gone = cancel(&x.app, &x.s.shop.owner, &undone, refund).await;
    expect(&gone, StatusCode::OK);
    // Biografia: 4 sold; 3 expired units on the shelf don't help, 2 coming do.
    let biografia = x.variant("Biografia").await;
    let units = x.units((natal, &biografia), 4, None).await;
    x.sell(natal, &units, "2027-02-01").await;
    x.units((natal, &biografia), 3, Some("2027-03-09")).await;
    let sent = x.units((jandu, &biografia), 2, None).await;
    let sent: Vec<&str> = sent.iter().map(String::as_str).collect();
    transfer(&x.app, &x.s.shop.owner, (jandu, natal), &sent).await;
    // Coffee: 3 sold, none left. Dazzle: one sale says little. Egeo: 2 sold,
    // 2 left (expiring today: still sellable).
    let coffee = x.variant("Coffee").await;
    let units = x.units((natal, &coffee), 3, None).await;
    x.sell(natal, &units, "2027-02-01").await;
    let dazzle = x.variant("Dazzle").await;
    let units = x.units((natal, &dazzle), 1, None).await;
    x.sell(natal, &units, "2027-02-01").await;
    let egeo = x.variant("Egeo").await;
    let units = x.units((natal, &egeo), 4, Some("2027-03-10")).await;
    x.sell(natal, &units[..2], "2027-02-01").await;
    // In Janduís Coffee sold 2 and has 1: each store on its own.
    let units = x.units((jandu, &coffee), 3, None).await;
    x.sell(jandu, &units[..2], "2027-02-01").await;

    let owner = &x.s.shop.owner;
    let all = x.report(owner, "").await;
    assert_eq!(
        all["period"],
        json!({ "from": "2027-01-10", "to": "2027-03-10" })
    );
    // 0 of 3; then half, the most sold first, then by name.
    assert_eq!(
        rows(&all),
        [
            json!(["Coffee", "Natal", 3, 0, 0]),
            json!(["Biografia", "Natal", 4, 0, 2]),
            json!(["Asad", "Natal", 2, 1, 0]),
            json!(["Coffee", "Janduís", 2, 1, 0]),
        ]
    );
    let there = x.report(owner, &format!("store_id={jandu}")).await;
    assert_eq!(rows(&there), [json!(["Coffee", "Janduís", 2, 1, 0])]);
}

/// A closed store has no shelf to fill again.
#[sqlx::test(migrations = "../../migrations")]
async fn an_archived_store_runs_low_on_nothing(pool: PgPool) {
    let x = counter(pool).await;
    let owner = &x.s.shop.owner;
    let caico = create_store(&x.app, owner, "Caicó").await;
    let asad = x.variant("Asad").await;
    let units = x.units((&caico, &asad), 2, None).await;
    x.sell(&caico, &units, "2027-03-01").await;
    assert_eq!(x.report(owner, "").await["items"][0]["sold_units"], 2);
    let archived = act(&x.app, owner, &format!("/stores/{caico}/archive")).await;
    assert!(archived.status.is_success(), "{}", archived.body);
    assert_eq!(rows(&x.report(owner, "").await), Vec::<Value>::new());
}

/// 31 products sold out alike: by name, 30 and then the last.
#[sqlx::test(migrations = "../../migrations")]
async fn items_come_30_at_a_time(pool: PgPool) {
    let x = counter(pool).await;
    let natal = x.s.natal.as_str();
    let names: Vec<String> = (10..41).map(|n| format!("Produto {n}")).collect();
    for name in &names {
        let variant = x.variant(name).await;
        let units = x.units((natal, &variant), 2, None).await;
        x.sell(natal, &units, "2027-03-01").await;
    }
    let owner = &x.s.shop.owner;
    let first = x.report(owner, "").await;
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = x.report(owner, &format!("cursor={cursor}")).await;
    assert_eq!(second["next_cursor"], Value::Null);
    assert_eq!((rows(&first).len(), rows(&second).len()), (30, 1));
    let seen: Vec<Value> = [rows(&first), rows(&second)]
        .concat()
        .iter()
        .map(|row| row[0].clone())
        .collect();
    assert_eq!(json!(seen), json!(names));
}
