//! `GET /reports/sales-by-brand` and `/reports/sales-by-product`: units,
//! what they brought in after each sale's discount, and profit, worked out
//! by hand; the three orders; pages; and which periods are refused.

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

use support::catalog::{expect, id_of, post, simple_product, variant};
use support::inventory::{Stores, app_at, codes_of, post_entry, stores, utc};
use support::reports::{branded, cancelled_at, column, receive_at, report, sell_on};
use support::sales::{cancel, pay, post_sale, sale_body};
use support::team::get;
use uuid::Uuid;

/// March 2027 in Natal, seen on the 10th:
/// - Essencial (Natura, 100,00, cost 90,00): 2 units;
/// - Malbec (Boticário, 50,00, cost 10,00): 3 units;
/// - Sacola (no brand, 30,00, cost 5,00): 1 unit.
///
/// Sales: March 1, one Essencial + one Malbec for 135,00 (10 % off 150,00:
/// 90,00 + 45,00); March 2, one Essencial for 100,00; March 9, two Malbec +
/// one Sacola for 130,00 (full price). One Malbec sold on March 3 was
/// cancelled, and one was sold on February 28.
async fn march(pool: &PgPool) -> (Router, Stores) {
    let app = app_at(pool.clone(), utc(2027, Month::March, 10, (15, 0, 0)));
    let s = stores(&app, "acme").await;
    let owner = s.shop.owner.clone();
    let essencial = branded(&app, &owner, "Essencial", 10000, "Natura").await;
    let malbec = branded(&app, &owner, "Malbec", 5000, "Boticário").await;
    let sacola = simple_product(&app, &owner, "Sacola", 3000).await;
    let sacola = sacola["variants"][0]["id"].as_str().unwrap().to_owned();
    let e = receive_at(&app, &owner, (&s.natal, &essencial), (2, 9000), None).await;
    let m = receive_at(&app, &owner, (&s.natal, &malbec), (5, 1000), None).await;
    let b = receive_at(&app, &owner, (&s.natal, &sacola), (1, 500), None).await;
    let mut discounted = sale_body(&s.natal, &[&e[0], &m[0]], json!([pay("pix", 13500)]));
    discounted["discount"] = json!({ "percent": 10 });
    discounted["sold_on"] = json!("2027-03-01");
    expect(
        &post_sale(&app, &owner, discounted).await,
        StatusCode::CREATED,
    );
    let sell = |codes: Vec<String>, total, day| {
        let (app, owner, natal) = (&app, &owner, &s.natal);
        async move {
            let codes: Vec<&str> = codes.iter().map(String::as_str).collect();
            sell_on(app, owner, (natal, &codes), total, day).await
        }
    };
    sell(vec![e[1].clone()], 10000, "2027-03-02").await;
    let undone = sell(vec![m[3].clone()], 5000, "2027-03-03").await;
    let refund = json!([pay("pix", 5000)]);
    expect(&cancel(&app, &owner, &undone, refund).await, StatusCode::OK);
    cancelled_at(pool, &undone, "2027-03-04T15:00:00Z").await;
    let last = vec![m[1].clone(), m[2].clone(), b[0].clone()];
    sell(last, 13000, "2027-03-09").await;
    sell(vec![m[4].clone()], 5000, "2027-02-28").await;
    (app, s)
}

const MARCH: &str = "from=2027-03-01&to=2027-03-10";

/// [name, units, net, profit] per item.
fn rows(ranking: &Value, name: &str) -> Vec<Value> {
    let items = ranking["items"].as_array().unwrap();
    let row = |item: &Value| {
        let sold = &item["sold"];
        let name = item.pointer(name).cloned().unwrap_or(Value::Null);
        json!([name, sold["units"], sold["net_cents"], sold["profit_cents"]])
    };
    items.iter().map(row).collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn brands_and_products_add_up_what_was_charged(pool: PgPool) {
    let (app, s) = march(&pool).await;
    let owner = &s.shop.owner;
    let total = json!({ "units": 6, "net_cents": 36500, "profit_cents": 15000 });

    let brands = report(&app, owner, &format!("/reports/sales-by-brand?{MARCH}")).await;
    assert_eq!(brands["total"], total);
    assert_eq!(
        rows(&brands, "/brand/name"),
        [
            json!(["Natura", 2, 19000, 1000]),
            json!(["Boticário", 3, 14500, 11500]),
            json!([null, 1, 3000, 2500]),
        ]
    );
    assert_eq!(brands["items"][2]["brand"], Value::Null, "present and null");

    let products = report(&app, owner, &format!("/reports/sales-by-product?{MARCH}")).await;
    assert_eq!(products["total"], total);
    assert_eq!(
        rows(&products, "/variant/product/name"),
        [
            json!(["Essencial", 2, 19000, 1000]),
            json!(["Malbec", 3, 14500, 11500]),
            json!(["Sacola", 1, 3000, 2500]),
        ]
    );
    assert_eq!(products["next_cursor"], Value::Null);
    let month = report(&app, owner, "/reports/month?month=2027-03").await;
    assert_eq!(month["current"]["sold_cents"], 36500);
    assert_eq!(month["current"]["profit_cents"], 15000);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_ranking_is_ordered_by_net_units_or_profit(pool: PgPool) {
    let (app, s) = march(&pool).await;
    for (order, products, brands) in [
        (
            "net",
            ["Essencial", "Malbec", "Sacola"],
            json!(["Natura", "Boticário", null]),
        ),
        (
            "units",
            ["Malbec", "Essencial", "Sacola"],
            json!(["Boticário", "Natura", null]),
        ),
        (
            "profit",
            ["Malbec", "Sacola", "Essencial"],
            json!(["Boticário", null, "Natura"]),
        ),
    ] {
        let read = async |by: &str| {
            let path = format!("/reports/sales-by-{by}?{MARCH}&order_by={order}");
            report(&app, &s.shop.owner, &path).await
        };
        let by_product = read("product").await;
        assert_eq!(
            column(&by_product, "/items", "/variant/product/name"),
            products,
            "{order}"
        );
        let by_brand: Vec<Value> = rows(&read("brand").await, "/brand/name")
            .iter()
            .map(|row| row[0].clone())
            .collect();
        assert_eq!(json!(by_brand), brands, "{order}");
    }
}

/// 31 variants of one product, each sold once for the same price: the pages
/// follow the names, miss nothing and repeat nothing.
#[sqlx::test(migrations = "../../migrations")]
async fn products_come_30_at_a_time(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let s = stores(&app, "acme").await;
    let owner = &s.shop.owner;
    let labels: Vec<String> = (1..=31).map(|n| format!("Cor {n}")).collect();
    let variants: Vec<Value> = labels
        .iter()
        .map(|label| json!({ "label": label, "sale_price_cents": 1000 }))
        .collect();
    let body = json!({ "name": "Batom", "variants": variants });
    let product = expect(
        &post(&app, owner, "/catalog/products", body).await,
        StatusCode::CREATED,
    );
    let items: Vec<Value> = labels
        .iter()
        .map(|label| json!({ "variant_id": id_of(variant(&product, label)), "quantity": 1, "unit_cost_cents": 400 }))
        .collect();
    let entry = json!({ "store_id": s.natal, "idempotency_key": Uuid::now_v7(), "items": items });
    let codes = codes_of(&expect(
        &post_entry(&app, owner, entry).await,
        StatusCode::CREATED,
    ));
    let codes: Vec<&str> = codes.iter().map(String::as_str).collect();
    sell_on(&app, owner, (&s.natal, &codes), 31000, "2027-03-10").await;

    let path = format!("/reports/sales-by-product?{MARCH}");
    let first = report(&app, owner, &path).await;
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = report(&app, owner, &format!("{path}&cursor={cursor}")).await;
    assert_eq!(second["next_cursor"], Value::Null);
    assert_eq!(first["total"], second["total"], "over every page");
    let mut seen = column(&first, "/items", "/variant/label");
    assert_eq!(seen.len(), 30);
    seen.extend(column(&second, "/items", "/variant/label"));
    assert_eq!(json!(seen), json!(labels));

    for query in ["order_by=units&cursor=", "cursor=x"] {
        let reply = get(&app, &format!("{path}&{query}{cursor}"), owner).await;
        let problem = expect(&reply, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(
            problem["detail"], "cursor is invalid: pass next_cursor from the previous page",
            "{query}: a cursor goes with its order"
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_period_is_two_dates_at_most_366_days_apart(pool: PgPool) {
    let app = support::app(pool);
    let owner = support::catalog::owner_only(&app, "acme").await;
    for report in ["sales-by-brand", "sales-by-product", "losses"] {
        for (query, says) in [
            ("from=2028-01-01&to=2029-01-01", "367 days; at most 366"),
            ("from=2027-03-02&to=2027-03-01", "from must not be after to"),
            (
                "from=2027-02-30&to=2027-03-01",
                "from \"2027-02-30\" is not a date",
            ),
            ("from=2027-03-01", "missing field `to`"),
        ] {
            let reply = get(&app, &format!("/reports/{report}?{query}"), &owner).await;
            let problem = expect(&reply, StatusCode::UNPROCESSABLE_ENTITY);
            let detail = problem["detail"].as_str().unwrap();
            assert!(detail.contains(says), "{report}?{query}: {detail}");
        }
        let year = format!("/reports/{report}?from=2028-01-01&to=2028-12-31");
        assert_eq!(get(&app, &year, &owner).await.status, StatusCode::OK);
    }
}
