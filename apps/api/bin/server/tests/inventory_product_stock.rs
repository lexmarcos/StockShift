//! `/stock/products`: units in stock and lots per product for a page of the
//! product list, inside the caller's stores (store policy).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::{StatusCode, header};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Month;

mod support;

use support::catalog::{act, expect, id_of, perfume, simple_product, variant};
use support::inventory::{app_at, entry_body, post_entry, stores, utc, write_off, write_off_body};
use support::team::get;

/// Receives `quantity` units of `variant` (lot "L1", `expires`) into `store`;
/// returns their codes.
async fn receive_lot(
    app: &Router,
    cookie: &str,
    (store, variant): (&str, &str),
    quantity: i64,
    expires: &str,
) -> Vec<String> {
    let body = entry_body(store, variant, quantity, Some(expires));
    let entry = expect(&post_entry(app, cookie, body).await, StatusCode::CREATED);
    support::inventory::codes_of(&entry)
}

async fn product_stock(app: &Router, cookie: &str, ids: &[&str]) -> Value {
    let path = format!("/stock/products?product_ids={}", ids.join(","));
    expect(&get(app, &path, cookie).await, StatusCode::OK)
}

fn summary(answer: &Value) -> Vec<(String, i64, i64)> {
    let items = answer.as_array().unwrap();
    items
        .iter()
        .map(|s| {
            (
                s["product_id"].as_str().unwrap().to_owned(),
                s["in_stock"].as_i64().unwrap(),
                s["lots"].as_i64().unwrap(),
            )
        })
        .collect()
}

/// Kaiak: 100 ml lot (2027-06-30) with 2 units in Natal (one written off
/// later) and 3 in Janduís — one lot in two stores — and an archived 50 ml
/// with 1 expired unit in Natal. "Sem estoque" has none.
#[sqlx::test(migrations = "../../migrations")]
async fn counts_units_and_distinct_lots_per_product_in_the_callers_stores(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 15, (12, 0, 0)));
    let s = stores(&app, "acme").await;
    let kaiak = perfume(&app, &s.shop.owner).await;
    let big = id_of(variant(&kaiak, "100 ml"));
    let small = id_of(variant(&kaiak, "50 ml"));
    let natal = receive_lot(&app, &s.shop.operator, (&s.natal, &big), 2, "2027-06-30").await;
    receive_lot(&app, &s.shop.operator, (&s.jandu, &big), 3, "2027-06-30").await;
    receive_lot(&app, &s.shop.operator, (&s.natal, &small), 1, "2027-03-01").await;
    let gone = write_off_body(&s.natal, &[&natal[0]], "gift");
    expect(
        &write_off(&app, &s.shop.operator, gone).await,
        StatusCode::CREATED,
    );
    let archive = format!("/catalog/variants/{small}/archive");
    expect(&act(&app, &s.shop.owner, &archive).await, StatusCode::OK);
    let empty = id_of(&simple_product(&app, &s.shop.owner, "Sem estoque", 100).await);
    let other = stores(&app, "other").await;
    let foreign = id_of(&simple_product(&app, &other.shop.owner, "Alheio", 100).await);
    let unknown = uuid::Uuid::now_v7().to_string();
    let kaiak = id_of(&kaiak);
    let asked = [&*empty, &*unknown, &*kaiak, &*foreign, &*empty];

    let owner = product_stock(&app, &s.shop.owner, &asked).await;
    let seller = product_stock(&app, &s.shop.seller, &asked).await;
    let manager = product_stock(&app, &s.shop.manager, &asked).await;

    assert_eq!(
        summary(&owner),
        [(empty.clone(), 0, 0), (kaiak.clone(), 5, 2)],
        "both stores; the archived variant's expired unit counts; one lot in two stores counts once"
    );
    assert_eq!(
        summary(&seller),
        [(empty.clone(), 0, 0), (kaiak.clone(), 2, 2)],
        "Natal only: Janduís is invisible to the seller"
    );
    assert_eq!(
        summary(&manager),
        [(empty.clone(), 0, 0), (kaiak.clone(), 0, 0)],
        "a member of no store sees the products, with nothing in stock"
    );
    assert_eq!(
        owner[0],
        json!({ "product_id": asked[0], "in_stock": 0, "lots": 0 })
    );
}

/// `store_id` narrows the count to one store (the web's current store);
/// a store the caller can't access — someone else's in the company, another
/// company's, or none at all — counts nothing, by the store policy.
#[sqlx::test(migrations = "../../migrations")]
async fn store_id_counts_only_that_store_and_nothing_outside_the_callers_scope(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 15, (12, 0, 0)));
    let s = stores(&app, "acme").await;
    let kaiak = perfume(&app, &s.shop.owner).await;
    let big = id_of(variant(&kaiak, "100 ml"));
    let small = id_of(variant(&kaiak, "50 ml"));
    receive_lot(&app, &s.shop.operator, (&s.natal, &big), 2, "2027-06-30").await;
    receive_lot(&app, &s.shop.operator, (&s.natal, &small), 1, "2027-09-30").await;
    receive_lot(&app, &s.shop.operator, (&s.jandu, &big), 3, "2027-06-30").await;
    let other = stores(&app, "other").await;
    let kaiak = id_of(&kaiak);
    let unknown = uuid::Uuid::now_v7().to_string();

    let natal = product_stock_in(&app, &s.shop.owner, &kaiak, &s.natal).await;
    let jandu = product_stock_in(&app, &s.shop.owner, &kaiak, &s.jandu).await;
    let seller_natal = product_stock_in(&app, &s.shop.seller, &kaiak, &s.natal).await;
    let seller_jandu = product_stock_in(&app, &s.shop.seller, &kaiak, &s.jandu).await;
    let foreign = product_stock_in(&app, &s.shop.owner, &kaiak, &other.natal).await;
    let nowhere = product_stock_in(&app, &s.shop.owner, &kaiak, &unknown).await;

    assert_eq!(summary(&natal), [(kaiak.clone(), 3, 2)], "Natal's two lots");
    assert_eq!(summary(&jandu), [(kaiak.clone(), 3, 1)], "Janduís only");
    assert_eq!(summary(&seller_natal), [(kaiak.clone(), 3, 2)]);
    assert_eq!(
        summary(&seller_jandu),
        [(kaiak.clone(), 0, 0)],
        "the seller isn't in Janduís: zeros, not a 404 or Janduís' units"
    );
    assert_eq!(
        summary(&foreign),
        [(kaiak.clone(), 0, 0)],
        "another company's store"
    );
    assert_eq!(
        summary(&nowhere),
        [(kaiak.clone(), 0, 0)],
        "an unknown store"
    );

    let malformed = get(
        &app,
        &format!("/stock/products?product_ids={kaiak}&store_id=natal"),
        &s.shop.owner,
    )
    .await;
    assert_eq!(malformed.status, StatusCode::UNPROCESSABLE_ENTITY);
    let content_type = malformed.headers.get(header::CONTENT_TYPE).unwrap();
    assert_eq!(content_type, "application/problem+json");
}

async fn product_stock_in(app: &Router, cookie: &str, product: &str, store: &str) -> Value {
    let path = format!("/stock/products?product_ids={product}&store_id={store}");
    expect(&get(app, &path, cookie).await, StatusCode::OK)
}

#[sqlx::test(migrations = "../../migrations")]
async fn malformed_or_too_many_ids_are_422_problems(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let id = uuid::Uuid::now_v7().to_string();
    let hundred = vec![id.as_str(); 100].join(",");
    let too_many = vec![id.as_str(); 101].join(",");
    let ok = get(
        &app,
        &format!("/stock/products?product_ids={hundred}"),
        &s.shop.seller,
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK, "{}", ok.body);

    for query in [
        "product_ids=nope".to_owned(),
        "product_ids=".to_owned(),
        format!("product_ids={id},"),
        format!("product_ids={too_many}"),
        String::new(),
    ] {
        let reply = get(&app, &format!("/stock/products?{query}"), &s.shop.seller).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{query}");
        let content_type = reply.headers.get(header::CONTENT_TYPE).unwrap();
        assert_eq!(content_type, "application/problem+json", "{query}");
    }
    let reply = get(
        &app,
        &format!("/stock/products?product_ids={too_many}"),
        &s.shop.seller,
    )
    .await;
    assert_eq!(
        reply.json()["detail"],
        "product_ids: at most 100 ids, got 101"
    );
}
