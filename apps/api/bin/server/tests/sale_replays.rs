//! A sale's idempotency key answers only the request that made it. The same
//! request again (tomorrow, after a price change, after the cancellation) is
//! that sale; any other one is a 409 naming it, so a seller is never told a
//! sale was made that nobody recorded (2026-12-27: a draft left mid-send was
//! changed and finished, and the app said the first sale was the second).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::collections::BTreeSet;

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Month;

mod support;

use support::catalog::{expect, id_of};
use support::charges::{approved_charge, pay_with};
use support::client::Reply;
use support::fiado::fiado;
use support::inventory::{app_at, put, receive, utc};
use support::sales::{
    Shop, cancel, customer_id, patch_customer, pay, pay_credit, post_sale, sale_body, sales_shop,
    unit_state, until_waiting,
};
use support::team::get;

fn detail(reply: &Reply) -> String {
    let body: Value = serde_json::from_str(&reply.body).unwrap();
    body["detail"].as_str().unwrap().to_owned()
}

/// What a key used by another request says, naming the sale it made.
fn taken(body: &Value, sale: &str) -> String {
    let key = body["idempotency_key"].as_str().unwrap();
    format!("idempotency key {key} was already used by another request, which made sale {sale}")
}

async fn sales_count(app: &Router, shop: &Shop) -> usize {
    let page = expect(
        &get(app, "/sales", &shop.x.s.shop.owner).await,
        StatusCode::OK,
    );
    page["items"].as_array().unwrap().len()
}

/// Two units (319,80) less 10 %: 287,82 in pix, credit in 2x and fiado in 2x.
fn full_body(shop: &Shop, customer: &str) -> Value {
    let codes = [shop.natal_codes[0].as_str(), shop.natal_codes[1].as_str()];
    let payments = json!([
        pay("pix", 10000),
        pay_credit(10000, 2),
        fiado(8782, 2, "2027-01-10")
    ]);
    let mut body = sale_body(&shop.x.s.natal, &codes, payments);
    body["discount"] = json!({ "percent": 10 });
    body["customer_id"] = json!(customer);
    body
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_request_again_is_the_sale_as_it_is_now(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 25, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let bia = customer_id(&app, &s.shop.seller, "Bia").await;
    let body = full_body(&shop, &bia);
    let made = expect(
        &post_sale(&app, &s.shop.seller, body.clone()).await,
        StatusCode::CREATED,
    );

    // The same thing in other words: codes in another order and as the QR
    // has them, the discount in cents, today's date spelled out.
    let mut reworded = body.clone();
    reworded["unit_codes"] = json!([
        shop.natal_codes[1],
        format!("SS1:{}", shop.natal_codes[0].to_lowercase())
    ]);
    reworded["discount"] = json!({ "cents": 3198 });
    reworded["sold_on"] = json!("2026-12-25");
    // The web's retry on the next day: the day the first request left out.
    let mut pinned = body.clone();
    pinned["sold_on"] = json!("2026-12-25");

    let price = json!({ "sale_price_cents": 9990 });
    let path = format!("/stores/{}/prices/{}", s.natal, shop.variant);
    expect(
        &put(&app, &s.shop.owner, &path, price).await,
        StatusCode::OK,
    );
    let change = json!({ "name": "Beatriz", "archived": true });
    expect(
        &patch_customer(&app, &s.shop.owner, &bia, change).await,
        StatusCode::OK,
    );
    let next_day = app_at(pool, utc(2026, Month::December, 26, (15, 0, 0)));
    for (app, repeat) in [
        (&app, &body),
        (&app, &reworded),
        (&next_day, &body),
        (&next_day, &pinned),
    ] {
        let reply = post_sale(app, &s.shop.seller, repeat.clone()).await;
        assert_eq!(expect(&reply, StatusCode::OK)["id"], made["id"]);
    }

    let refunds = json!([pay("pix", 20000)]);
    let id = id_of(&made);
    expect(
        &cancel(&app, &s.shop.manager, &id, refunds).await,
        StatusCode::OK,
    );
    let after = expect(
        &post_sale(&next_day, &s.shop.seller, pinned).await,
        StatusCode::OK,
    );
    assert_eq!(
        (&after["id"], &after["status"]),
        (&made["id"], &json!("cancelled"))
    );
    assert_eq!(sales_count(&app, &shop).await, 1);
}

/// `body` with the JSON pointer `at` set to `value`.
fn changed(body: &Value, at: &str, value: Value) -> Value {
    let mut other = body.clone();
    let (parent, field) = at.rsplit_once('/').unwrap();
    match other.pointer_mut(parent).unwrap() {
        Value::Array(rows) => rows[field.parse::<usize>().unwrap()] = value,
        parent => parent[field] = value,
    }
    other
}

/// The contract's properties of `schema`.
fn properties(schema: &str) -> BTreeSet<String> {
    let spec: Value = serde_json::from_str(include_str!("../../../openapi.json")).unwrap();
    let schema = &spec["components"]["schemas"][schema];
    schema["properties"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect()
}

/// (schema, property, the request with only that changed). A property of
/// the contract with no line here fails the test below: a new field of the
/// request has to be compared, and shown to be.
fn one_change_each(
    body: &Value,
    shop: &Shop,
    (other_customer, charge): (&str, &str),
) -> Vec<(&'static str, &'static str, Value)> {
    let sale = "CreateSaleRequest";
    let row = "MoneyRowRequest";
    let terms = "InstallmentsRequest";
    let codes = &shop.natal_codes;
    let on = |at: &str, value: Value| changed(body, at, value);
    let mut cents_moved = on("/payments/0/amount_cents", json!(9999));
    cents_moved["payments"][1]["amount_cents"] = json!(10001);
    let mut swapped = body.clone();
    swapped["payments"].as_array_mut().unwrap().swap(0, 1);
    vec![
        (sale, "store_id", on("/store_id", json!(shop.x.s.jandu))),
        (sale, "unit_codes", on("/unit_codes", json!([codes[0]]))),
        (
            sale,
            "unit_codes",
            on("/unit_codes", json!([codes[0], codes[2]])),
        ),
        (sale, "unit_codes", on("/unit_codes", json!(codes))),
        (
            sale,
            "customer_id",
            on("/customer_id", json!(other_customer)),
        ),
        (sale, "customer_id", on("/customer_id", Value::Null)),
        (sale, "discount", on("/discount", json!({ "cents": 3197 }))),
        (sale, "discount", on("/discount", Value::Null)),
        (
            sale,
            "payments",
            on("/payments", json!([pay("pix", 28782)])),
        ),
        (sale, "payments", swapped),
        (sale, "note", on("/note", json!("Outra"))),
        (sale, "note", on("/note", Value::Null)),
        (sale, "sold_on", on("/sold_on", json!("2026-12-24"))),
        (row, "method", on("/payments/0/method", json!("cash"))),
        (row, "amount_cents", cents_moved),
        (row, "charge_id", on("/payments/1", pay_with(charge, 10000))),
        (
            row,
            "card_installments",
            on("/payments/1/card_installments", json!(3)),
        ),
        (
            row,
            "installments",
            on("/payments/2/installments/count", json!(1)),
        ),
        (
            terms,
            "count",
            on("/payments/2/installments/count", json!(3)),
        ),
        (
            terms,
            "first_due_on",
            on("/payments/2/installments/first_due_on", json!("2027-01-11")),
        ),
    ]
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_request_with_the_key_is_refused_naming_the_sale(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 25, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 3).await;
    let s = &shop.x.s;
    let bia = customer_id(&app, &s.shop.seller, "Bia").await;
    let caio = customer_id(&app, &s.shop.seller, "Caio").await;
    let charge = approved_charge(&app, &s.shop.seller, &s.natal, 10000).await;
    let body = full_body(&shop, &bia);
    let made = expect(
        &post_sale(&app, &s.shop.seller, body.clone()).await,
        StatusCode::CREATED,
    );
    let says = taken(&body, &id_of(&made));

    let changes = one_change_each(&body, &shop, (&caio, &charge));
    // The owner reaches both stores, so nothing else could refuse her.
    for (_, field, other) in &changes {
        let reply = post_sale(&app, &s.shop.owner, other.clone()).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{field} {}", reply.body);
        assert_eq!(detail(&reply), says, "{field}");
    }
    for schema in [
        "CreateSaleRequest",
        "MoneyRowRequest",
        "InstallmentsRequest",
    ] {
        let mut shown: BTreeSet<String> = changes
            .iter()
            .filter(|(of, _, _)| *of == schema)
            .map(|(_, field, _)| (*field).to_owned())
            .collect();
        if schema == "CreateSaleRequest" {
            shown.insert("idempotency_key".to_owned());
        }
        assert_eq!(shown, properties(schema), "{schema}: every property");
    }

    assert_eq!(sales_count(&app, &shop).await, 1);
    let left = unit_state(&app, &s.shop.operator, &shop.natal_codes[2]).await;
    assert_eq!(left.0, "in_stock");
    // What she was selling goes with a key of its own.
    let rest = [shop.natal_codes[2].as_str()];
    let fresh = sale_body(&s.natal, &rest, json!([pay("cash", 15990)]));
    expect(
        &post_sale(&app, &s.shop.seller, fresh).await,
        StatusCode::CREATED,
    );
}

/// A sale in a store the caller can't access: its id is not hers to know.
#[sqlx::test(migrations = "../../migrations")]
async fn a_key_taken_in_another_store_names_no_sale(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let there = receive(&app, &s.shop.owner, &s.jandu, &shop.variant, 1).await;
    let body = sale_body(&s.jandu, &[&there[0]], json!([pay("pix", 15990)]));
    expect(
        &post_sale(&app, &s.shop.owner, body.clone()).await,
        StatusCode::CREATED,
    );
    let mut hers = sale_body(
        &s.natal,
        &[&shop.natal_codes[0]],
        json!([pay("pix", 15990)]),
    );
    hers["idempotency_key"] = body["idempotency_key"].clone();
    let reply = post_sale(&app, &s.shop.seller, hers).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    let key = body["idempotency_key"].as_str().unwrap();
    let says = format!("idempotency key {key} was already used by another request");
    assert_eq!(detail(&reply), says);
}

/// A credit card sale from before 0032 never said its installments, and a
/// repeat has to: nobody can tell whether it is the same, so it is refused
/// (naming the sale), never taken for it.
#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_whose_installments_nobody_recorded_is_not_assumed_the_same(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let paid = json!([pay_credit(15990, 1)]);
    let body = sale_body(&s.natal, &[&shop.natal_codes[0]], paid);
    let made = expect(
        &post_sale(&app, &s.shop.seller, body.clone()).await,
        StatusCode::CREATED,
    );
    for sql in [
        "ALTER TABLE sale_payments DROP CONSTRAINT sale_payments_card_installments_known",
        "UPDATE sale_payments SET card_installments = NULL",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let reply = post_sale(&app, &s.shop.seller, body.clone()).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(detail(&reply), taken(&body, &id_of(&made)));
}

/// Both requests are past every check and wait to write the sale's row (a
/// lock on the table holds them there), so only the key's unique index can
/// tell them apart; then the lock is released.
async fn at_the_insert(
    pool: &PgPool,
    app: &Router,
    cookie: &str,
    bodies: [Value; 2],
) -> [Reply; 2] {
    let mut held = pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE sales IN SHARE MODE")
        .execute(&mut *held)
        .await
        .unwrap();
    let [a, b] = bodies.map(|body| {
        let (app, cookie) = (app.clone(), cookie.to_owned());
        tokio::spawn(async move { post_sale(&app, &cookie, body).await })
    });
    until_waiting(pool, 2).await;
    held.rollback().await.unwrap();
    [a.await.unwrap(), b.await.unwrap()]
}

/// Two tabs finish the same draft at once, each with its own items: one
/// sale is made, the other is told so and its unit stays in stock.
#[sqlx::test(migrations = "../../migrations")]
async fn two_requests_racing_for_one_key_make_one_sale(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let paid = json!([pay("pix", 15990)]);
    let first = sale_body(&s.natal, &[&shop.natal_codes[0]], paid);
    let second = changed(&first, "/unit_codes", json!([shop.natal_codes[1]]));
    let replies = at_the_insert(&pool, &app, &s.shop.seller, [first.clone(), second]).await;
    let won = usize::from(replies[0].status != StatusCode::CREATED);
    let made = expect(&replies[won], StatusCode::CREATED);
    let lost = &replies[1 - won];
    assert_eq!(lost.status, StatusCode::CONFLICT, "{}", lost.body);
    assert_eq!(detail(lost), taken(&first, &id_of(&made)));
    let states = [
        unit_state(&app, &s.shop.operator, &shop.natal_codes[won])
            .await
            .0,
        unit_state(&app, &s.shop.operator, &shop.natal_codes[1 - won])
            .await
            .0,
    ];
    assert_eq!(states, ["sold", "in_stock"]);
    assert_eq!(sales_count(&app, &shop).await, 1);
}

/// The same request twice at once (a retry while the first still runs)
/// waits on its units and is answered with the one sale.
#[sqlx::test(migrations = "../../migrations")]
async fn a_repeat_of_a_request_in_flight_is_its_sale(pool: PgPool) {
    let app = support::app(pool.clone());
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let paid = json!([pay("pix", 15990)]);
    let body = sale_body(&s.natal, &[&shop.natal_codes[0]], paid);
    let replies = at_the_insert(&pool, &app, &s.shop.seller, [body.clone(), body]).await;
    let mut statuses = replies.each_ref().map(|reply| reply.status);
    statuses.sort_unstable();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CREATED]);
    let ids = replies.map(|reply| {
        let sale: Value = serde_json::from_str(&reply.body).unwrap();
        id_of(&sale)
    });
    assert_eq!(ids[0], ids[1]);
    assert_eq!(sales_count(&app, &shop).await, 1);
}
