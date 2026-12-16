//! Stock views through the real router: one variant across stores (prices,
//! lots, expiry) and the overview (store scope, search, expiring filter,
//! pages).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Month;

mod support;

use support::catalog::{expect, id_of, post};
use support::inventory::{
    app_at, entry_body, post_entry, product_variant, put, receive, stores, utc, write_off,
    write_off_body,
};
use support::team::get;

async fn receive_expiring(
    app: &axum::Router,
    cookie: &str,
    store: &str,
    variant: &str,
    quantity: i64,
    expires: &str,
) {
    let body = entry_body(store, variant, quantity, Some(expires));
    expect(&post_entry(app, cookie, body).await, StatusCode::CREATED);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_variant_shows_price_stock_and_lots_per_store(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 15, (12, 0, 0)));
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    receive_expiring(&app, &s.shop.operator, &s.natal, &variant, 2, "2027-06-30").await;
    receive_expiring(&app, &s.shop.operator, &s.natal, &variant, 1, "2027-03-01").await;
    let undated = receive(&app, &s.shop.operator, &s.natal, &variant, 1).await;
    receive(&app, &s.shop.operator, &s.jandu, &variant, 4).await;
    expect(
        &write_off(
            &app,
            &s.shop.operator,
            write_off_body(&s.natal, &[&undated[0]], "gift"),
        )
        .await,
        StatusCode::CREATED,
    );
    put(
        &app,
        &s.shop.owner,
        &format!("/stores/{}/prices/{variant}", s.jandu),
        json!({ "sale_price_cents": 16990 }),
    )
    .await;

    let owner = expect(
        &get(&app, &format!("/stock/variants/{variant}"), &s.shop.owner).await,
        StatusCode::OK,
    );
    let seller = expect(
        &get(&app, &format!("/stock/variants/{variant}"), &s.shop.seller).await,
        StatusCode::OK,
    );

    assert_eq!(owner["variant"]["product"]["name"], "Kaiak");
    let summary: Vec<(Value, Value, Value, Value)> = owner["stores"]
        .as_array()
        .unwrap()
        .iter()
        .map(|st| {
            (
                st["store"]["name"].clone(),
                st["in_stock"].clone(),
                st["sale_price_cents"].clone(),
                st["overridden"].clone(),
            )
        })
        .collect();
    assert_eq!(
        summary,
        [
            (json!("Janduís"), json!(4), json!(16990), json!(true)),
            (json!("Natal"), json!(3), json!(15990), json!(false)),
        ]
    );
    let natal_lots: Vec<(Value, Value, Value)> = owner["stores"][1]["lots"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| {
            (
                l["lot"]["expires_on"].clone(),
                l["in_stock"].clone(),
                l["expired"].clone(),
            )
        })
        .collect();
    assert_eq!(
        natal_lots,
        [
            (json!("2027-03-01"), json!(1), json!(true)),
            (json!("2027-06-30"), json!(2), json!(false))
        ]
    );
    assert_eq!(
        owner["stores"][0]["lots"][0]["lot"]["expires_on"],
        Value::Null
    );
    let seller_stores: Vec<&Value> = seller["stores"]
        .as_array()
        .unwrap()
        .iter()
        .map(|st| &st["store"]["name"])
        .collect();
    assert_eq!(seller_stores, [&json!("Natal")]);
    let unknown = get(
        &app,
        &format!("/stock/variants/{}", uuid::Uuid::nil()),
        &s.shop.owner,
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
}

fn overview_summary(page: &Value) -> Vec<(String, i64, Value)> {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["variant"]["product"]["name"].as_str().unwrap().to_owned(),
                i["in_stock"].as_i64().unwrap(),
                i["next_expiry"].clone(),
            )
        })
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_overview_counts_in_stock_units_in_the_callers_stores(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 15, (12, 0, 0)));
    let s = stores(&app, "acme").await;
    let kaiak = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let essencial = product_variant(&app, &s.shop.owner, "Essencial", 20990).await;
    let lily = product_variant(&app, &s.shop.owner, "Lily", 25990).await;
    receive_expiring(&app, &s.shop.operator, &s.natal, &kaiak, 2, "2027-09-30").await;
    receive_expiring(&app, &s.shop.operator, &s.jandu, &kaiak, 3, "2027-03-20").await;
    receive_expiring(
        &app,
        &s.shop.operator,
        &s.natal,
        &essencial,
        1,
        "2027-03-10",
    )
    .await;
    receive(&app, &s.shop.operator, &s.jandu, &lily, 5).await;
    product_variant(&app, &s.shop.owner, "Sem estoque", 100).await;

    let owner = expect(
        &get(&app, "/stock/overview", &s.shop.owner).await,
        StatusCode::OK,
    );
    assert_eq!(
        overview_summary(&owner),
        [
            ("Essencial".to_owned(), 1, json!("2027-03-10")),
            ("Kaiak".to_owned(), 5, json!("2027-03-20")),
            ("Lily".to_owned(), 5, Value::Null),
        ]
    );
    assert_eq!(owner["items"][1]["stores"].as_array().unwrap().len(), 2);
    let seller = expect(
        &get(&app, "/stock/overview", &s.shop.seller).await,
        StatusCode::OK,
    );
    assert_eq!(
        overview_summary(&seller),
        [
            ("Essencial".to_owned(), 1, json!("2027-03-10")),
            ("Kaiak".to_owned(), 2, json!("2027-09-30"))
        ]
    );
    let jandu = expect(
        &get(
            &app,
            &format!("/stock/overview?store_id={}", s.jandu),
            &s.shop.owner,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(overview_summary(&jandu).len(), 2);
    let search = expect(
        &get(&app, "/stock/overview?search=KAI", &s.shop.owner).await,
        StatusCode::OK,
    );
    assert_eq!(
        overview_summary(&search),
        [("Kaiak".to_owned(), 5, json!("2027-03-20"))]
    );

    // Within 10 days of 15 March: Essencial (expired on the 10th) and Kaiak
    // (Janduís lot, the 20th), soonest first; Lily has no expiry.
    let expiring = expect(
        &get(
            &app,
            "/stock/overview?expiring_within_days=10",
            &s.shop.owner,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(
        overview_summary(&expiring),
        [
            ("Essencial".to_owned(), 1, json!("2027-03-10")),
            ("Kaiak".to_owned(), 5, json!("2027-03-20"))
        ]
    );
    let none = expect(
        &get(
            &app,
            "/stock/overview?expiring_within_days=0&search=kaiak",
            &s.shop.owner,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(overview_summary(&none), []);
    for bad in ["expiring_within_days=-1", "cursor=nope", "store_id=nope"] {
        let reply = get(&app, &format!("/stock/overview?{bad}"), &s.shop.owner).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}");
    }
    let other = stores(&app, "other").await;
    let foreign = get(
        &app,
        &format!("/stock/overview?store_id={}", other.natal),
        &s.shop.owner,
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
}

/// 31 variants in stock: two pages, every variant once, in name order.
#[sqlx::test(migrations = "../../migrations")]
async fn the_overview_pages_through_every_variant_once(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    for n in 0..31 {
        let variant = product_variant(&app, &s.shop.owner, &format!("Produto {n:02}"), 100).await;
        receive(&app, &s.shop.operator, &s.natal, &variant, 1).await;
    }

    let first = expect(
        &get(&app, "/stock/overview", &s.shop.seller).await,
        StatusCode::OK,
    );
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = expect(
        &get(
            &app,
            &format!("/stock/overview?cursor={cursor}"),
            &s.shop.seller,
        )
        .await,
        StatusCode::OK,
    );

    let names: Vec<String> = overview_summary(&first)
        .into_iter()
        .chain(overview_summary(&second))
        .map(|(name, _, _)| name)
        .collect();
    let expected: Vec<String> = (0..31).map(|n| format!("Produto {n:02}")).collect();
    assert_eq!(names, expected);
    assert_eq!(second["next_cursor"], Value::Null);
}

/// Variations of one product follow the numbers in their labels, like the
/// product page, and stay together before a longer product name.
#[sqlx::test(migrations = "../../migrations")]
async fn the_overview_lists_variations_by_the_number_in_their_label(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let sizes = |name: &str, labels: &[&str]| {
        let variants: Vec<Value> = labels
            .iter()
            .map(|label| json!({ "label": label, "sale_price_cents": 100 }))
            .collect();
        json!({ "name": name, "variants": variants })
    };
    for body in [
        sizes("Kaiak Aventura", &["25 ml", "5 ml"]),
        sizes("Kaiak", &["100 ml", "50 ml"]),
    ] {
        let reply = post(&app, &s.shop.owner, "/catalog/products", body).await;
        let product = expect(&reply, StatusCode::CREATED);
        for variant in product["variants"].as_array().unwrap() {
            receive(&app, &s.shop.operator, &s.natal, &id_of(variant), 1).await;
        }
    }

    let page = expect(
        &get(&app, "/stock/overview", &s.shop.seller).await,
        StatusCode::OK,
    );
    let shown: Vec<String> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| {
            let variant = &item["variant"];
            format!(
                "{} {}",
                variant["product"]["name"].as_str().unwrap(),
                variant["label"].as_str().unwrap()
            )
        })
        .collect();
    assert_eq!(
        shown,
        [
            "Kaiak 50 ml",
            "Kaiak 100 ml",
            "Kaiak Aventura 5 ml",
            "Kaiak Aventura 25 ml"
        ]
    );
}
