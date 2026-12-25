//! Sales over HTTP: the seller scans and sells units in stock in her store,
//! priced by the server (the store's effective price), with a discount on
//! the total and payments summing to it; idempotent by key; refused per
//! unit; cancelled as a whole by a manager, with refunds.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{act, expect, id_of};
use support::inventory::{
    app_at, codes_of, entry_body, post_entry, put, utc, write_off, write_off_body,
};
use support::photos::{png, upload};
use support::sales::{
    cancel, customer_id, pay, post_sale, sale_body, sales_shop, scan_for_sale, sell, show_sale,
    unit_state,
};
use support::team::get;
use time::Month;

fn line_codes(sale: &Value) -> Vec<String> {
    let lines = sale["lines"].as_array().unwrap();
    lines
        .iter()
        .map(|l| l["code"].as_str().unwrap().to_owned())
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_server_prices_the_sale_and_the_payments_must_match(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let price = json!({ "sale_price_cents": 14990 });
    let path = format!("/stores/{}/prices/{}", s.natal, shop.variant);
    expect(
        &put(&app, &s.shop.owner, &path, price).await,
        StatusCode::OK,
    );
    let codes: Vec<&str> = shop.natal_codes.iter().map(String::as_str).collect();

    // 2 × 149,90 = 299,80; 10 % = 29,98; total 269,82.
    let mut body = sale_body(
        &s.natal,
        &codes,
        json!([pay("pix", 20000), pay("cash", 6981)]),
    );
    body["discount"] = json!({ "percent": 10 });
    let short = post_sale(&app, &s.shop.seller, body.clone()).await;
    assert_eq!(
        short.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        short.body
    );
    assert!(
        short.body.contains("26981") && short.body.contains("26982"),
        "{}",
        short.body
    );

    body["payments"] = json!([pay("pix", 20000), pay("cash", 6982)]);
    let sale = expect(
        &post_sale(&app, &s.shop.seller, body.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(
        (
            &sale["subtotal_cents"],
            &sale["discount_cents"],
            &sale["total_cents"]
        ),
        (&json!(29980), &json!(2998), &json!(26982))
    );
    assert_eq!(sale["lines"][0]["unit_price_cents"], 14990);
    assert_eq!(sale["status"], "completed");
    assert_eq!(sale["seller"]["display_name"], "Member");
    assert_eq!(
        sale["payments"],
        json!([
            { "method": "pix", "amount_cents": 20000, "charge": null, "payment_link": null,
              "card_installments": null },
            { "method": "cash", "amount_cents": 6982, "charge": null, "payment_link": null,
              "card_installments": null },
        ])
    );
    let mut sorted = shop.natal_codes.clone();
    sorted.sort();
    assert_eq!(line_codes(&sale), sorted, "lines in code order");

    let again = expect(&post_sale(&app, &s.shop.seller, body).await, StatusCode::OK);
    assert_eq!(again["id"], sale["id"], "same key, same sale");

    let unit = expect(
        &get(&app, &format!("/stock/units/{}", codes[0]), &s.shop.seller).await,
        StatusCode::OK,
    );
    let last = unit["history"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(unit["status"], "sold");
    assert_eq!(last["kind"], "sold");
    assert_eq!(
        last["reference"],
        json!({ "kind": "sale", "id": sale["id"] })
    );

    let shown = expect(
        &show_sale(&app, &s.shop.seller, &id_of(&sale)).await,
        StatusCode::OK,
    );
    assert_eq!(shown["total_cents"], 26982);
    let listed = expect(
        &get(
            &app,
            &format!("/sales?store_id={}", s.natal),
            &s.shop.seller,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(listed["items"][0]["id"], sale["id"]);
    assert_eq!(listed["items"][0]["unit_count"], 2);
}

#[sqlx::test(migrations = "../../migrations")]
async fn bad_money_input_is_a_422_naming_it(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let code = shop.natal_codes[0].as_str();
    let cases = [
        (
            json!([pay("fiado", 15990)]),
            None,
            "payments[0].installments is required for fiado",
        ),
        (json!([pay("cheque", 15990)]), None, "payments[0].method"),
        (
            json!([pay("pix", 0)]),
            None,
            "payments[0].amount_cents must be > 0",
        ),
        (
            json!([]),
            Some(json!({ "cents": 15991 })),
            "more than the subtotal of 15990",
        ),
        (
            json!([pay("pix", 15990)]),
            Some(json!({ "percent": 12.345 })),
            "discount.percent",
        ),
    ];
    for (payments, discount, says) in cases {
        let mut body = sale_body(&s.natal, &[code], payments);
        body["discount"] = discount.unwrap_or(Value::Null);
        let refused = post_sale(&app, &s.shop.seller, body).await;
        assert_eq!(
            refused.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            refused.body
        );
        assert!(refused.body.contains(says), "{says}: {}", refused.body);
    }
    // A 100 % discount: total 0, nothing to pay.
    let mut free = sale_body(&s.natal, &[code], json!([]));
    free["discount"] = json!({ "percent": 100 });
    let sale = expect(
        &post_sale(&app, &s.shop.seller, free).await,
        StatusCode::CREATED,
    );
    assert_eq!(sale["total_cents"], 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_unit_that_cant_be_sold_is_named_with_why(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 3).await;
    let (s, natal) = (&shop.x.s, shop.x.s.natal.as_str());
    let (sold, gone, there) = (
        &shop.natal_codes[0],
        &shop.natal_codes[1],
        &shop.natal_codes[2],
    );
    sell(&app, &s.shop.seller, natal, &[sold]).await;
    let body = write_off_body(natal, &[gone], "damaged");
    expect(
        &write_off(&app, &s.shop.operator, body).await,
        StatusCode::CREATED,
    );
    let jandu =
        support::inventory::receive(&app, &s.shop.operator, &s.jandu, &shop.variant, 1).await;

    let cases = [
        (&s.shop.seller, sold.as_str(), "already sold"),
        (&s.shop.seller, gone.as_str(), "already written off"),
        (&s.shop.owner, jandu[0].as_str(), "in another store"),
    ];
    for (who, code, why) in cases {
        let refused = post_sale(
            &app,
            who,
            sale_body(natal, &[there, code], json!([pay("pix", 31980)])),
        )
        .await;
        assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
        assert!(
            refused
                .body
                .contains(&format!("unit {code} can't be sold: {why}")),
            "{}",
            refused.body
        );
        let scanned = expect(&scan_for_sale(&app, who, natal, code).await, StatusCode::OK);
        assert_eq!(
            (&scanned["sellable"], &scanned["refusal"]),
            (&json!(false), &json!(why))
        );
    }
    // The seller can't see Janduís: its unit doesn't exist for her.
    let hidden = post_sale(
        &app,
        &s.shop.seller,
        sale_body(natal, &[&jandu[0]], json!([pay("pix", 15990)])),
    )
    .await;
    assert_eq!(hidden.status, StatusCode::NOT_FOUND, "{}", hidden.body);
    assert_eq!(
        unit_state(&app, &s.shop.seller, there).await.0,
        "in_stock",
        "nothing half-sold"
    );
}

/// Expiry is judged on the API clock's date in America/Fortaleza.
#[sqlx::test(migrations = "../../migrations")]
async fn an_expired_unit_is_refused_on_the_clocks_date(pool: PgPool) {
    let late = app_at(pool.clone(), utc(2026, Month::July, 1, (3, 0, 0)));
    let in_time = app_at(pool, utc(2026, Month::July, 1, (2, 59, 59)));
    let shop = sales_shop(&late, "acme", 1).await;
    let s = &shop.x.s;
    let body = entry_body(&s.natal, &shop.variant, 2, Some("2026-06-30"));
    let entry = expect(
        &post_entry(&late, &s.shop.operator, body).await,
        StatusCode::CREATED,
    );
    let expiring = codes_of(&entry);

    let scanned = expect(
        &scan_for_sale(&late, &s.shop.seller, &s.natal, &expiring[0]).await,
        StatusCode::OK,
    );
    assert_eq!(scanned["refusal"], "expired on 2026-06-30");
    let refused = post_sale(
        &late,
        &s.shop.seller,
        sale_body(&s.natal, &[&expiring[0]], json!([pay("pix", 15990)])),
    )
    .await;
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    assert!(
        refused.body.contains("expired on 2026-06-30"),
        "{}",
        refused.body
    );
    sell(&in_time, &s.shop.seller, &s.natal, &[&expiring[1]]).await;
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_selling_screen_gets_what_it_shows(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let code = &shop.natal_codes[0];
    let unit = expect(
        &get(&app, &format!("/stock/units/{code}"), &s.shop.owner).await,
        StatusCode::OK,
    );
    let product = unit["variant"]["product"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let photo = expect(
        &upload(&app, &s.shop.owner, &product, "file", &png(2, 3)).await,
        StatusCode::CREATED,
    );

    let scanned = expect(
        &scan_for_sale(&app, &s.shop.seller, &s.natal, &format!("SS1:{code}")).await,
        StatusCode::OK,
    );
    assert_eq!(scanned["code"], code.as_str());
    assert_eq!(scanned["variant"]["product"]["name"], "Kaiak");
    assert_eq!(scanned["photo_url"], photo["url"]);
    assert_eq!(scanned["price_cents"], 15990);
    assert_eq!(
        (&scanned["sellable"], &scanned["refusal"]),
        (&json!(true), &Value::Null)
    );
    assert_eq!(
        scanned["cost_cents"],
        Value::Null,
        "a seller never sees costs"
    );
    let typo = scan_for_sale(&app, &s.shop.seller, &s.natal, "2222223").await;
    assert_eq!(
        typo.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        typo.body
    );
    let elsewhere = scan_for_sale(&app, &s.shop.seller, &s.jandu, code).await;
    assert_eq!(
        elsewhere.status,
        StatusCode::NOT_FOUND,
        "a store she can't access"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_cancels_the_whole_sale_and_refunds_what_was_paid(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let codes: Vec<&str> = shop.natal_codes.iter().map(String::as_str).collect();
    let customer = customer_id(&app, &s.shop.seller, "Maria José").await;
    let mut body = sale_body(
        &s.natal,
        &codes,
        json!([pay("pix", 30000), pay("cash", 1980)]),
    );
    body["customer_id"] = json!(customer);
    let sale = expect(
        &post_sale(&app, &s.shop.seller, body).await,
        StatusCode::CREATED,
    );
    assert_eq!(sale["customer"]["name"], "Maria José");
    let id = id_of(&sale);

    let seller = cancel(&app, &s.shop.seller, &id, json!([pay("pix", 31980)])).await;
    assert_eq!(seller.status, StatusCode::FORBIDDEN, "{}", seller.body);
    let short = cancel(&app, &s.shop.manager, &id, json!([pay("pix", 30000)])).await;
    assert_eq!(
        short.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        short.body
    );
    assert!(
        short.body.contains("30000") && short.body.contains("31980"),
        "{}",
        short.body
    );
    let fiado = cancel(&app, &s.shop.manager, &id, json!([pay("fiado", 31980)])).await;
    assert_eq!(
        fiado.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "no store credit"
    );

    let refunds = json!([pay("cash", 1980), pay("pix", 30000)]);
    let cancelled = expect(
        &cancel(&app, &s.shop.manager, &id, refunds.clone()).await,
        StatusCode::OK,
    );
    assert_eq!(cancelled["status"], "cancelled");
    assert_eq!(cancelled["cancellation"]["refunds"], refunds);
    assert_eq!(cancelled["cancellation"]["reason"], "Cliente desistiu");
    assert_eq!(cancelled["cancellation"]["by"]["display_name"], "Member");
    assert!(
        cancelled["lines"]
            .as_array()
            .unwrap()
            .iter()
            .all(|l| l["returned"] == true)
    );
    for code in &codes {
        assert_eq!(
            unit_state(&app, &s.shop.seller, code).await,
            ("in_stock".into(), "returned".into())
        );
    }
    let twice = cancel(&app, &s.shop.manager, &id, refunds).await;
    assert_eq!(twice.status, StatusCode::CONFLICT, "{}", twice.body);
    let shown = expect(&show_sale(&app, &s.shop.seller, &id).await, StatusCode::OK);
    assert_eq!(
        shown["cancellation"]["refunds"],
        cancelled["cancellation"]["refunds"]
    );
    let listed = get(
        &app,
        &format!("/sales?status=cancelled&customer_id={customer}"),
        &s.shop.manager,
    )
    .await;
    assert_eq!(
        expect(&listed, StatusCode::OK)["items"][0]["id"],
        sale["id"]
    );
    sell(&app, &s.shop.seller, &s.natal, &codes).await;
}

#[sqlx::test(migrations = "../../migrations")]
async fn sales_stay_in_their_store_and_customers_must_be_active(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    // The owner sells in Janduís, where the manager doesn't work.
    let jandu =
        support::inventory::receive(&app, &s.shop.operator, &s.jandu, &shop.variant, 1).await;
    let sale = sell(&app, &s.shop.owner, &s.jandu, &[&jandu[0]]).await;
    let id = id_of(&sale);
    assert_eq!(
        show_sale(&app, &s.shop.manager, &id).await.status,
        StatusCode::NOT_FOUND
    );
    let listed = expect(&get(&app, "/sales", &s.shop.manager).await, StatusCode::OK);
    assert_eq!(listed["items"], json!([]), "only the stores she works in");
    let refused = cancel(&app, &s.shop.manager, &id, json!([pay("pix", 15990)])).await;
    assert_eq!(refused.status, StatusCode::NOT_FOUND, "{}", refused.body);
    let operator = show_sale(&app, &shop.x.jandu_op, &id).await;
    assert_eq!(
        operator.status,
        StatusCode::FORBIDDEN,
        "no sales permission"
    );

    let other = support::catalog::owner_only(&app, "other").await;
    assert_eq!(
        show_sale(&app, &other, &id).await.status,
        StatusCode::NOT_FOUND
    );

    let customer = customer_id(&app, &s.shop.seller, "Ana").await;
    expect(
        &act(
            &app,
            &s.shop.seller,
            &format!("/customers/{customer}/archive"),
        )
        .await,
        StatusCode::OK,
    );
    let mut body = sale_body(
        &s.natal,
        &[&shop.natal_codes[1]],
        json!([pay("pix", 15990)]),
    );
    body["customer_id"] = json!(customer);
    let refused = post_sale(&app, &s.shop.seller, body.clone()).await;
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    assert!(refused.body.contains("archived"), "{}", refused.body);
    body["customer_id"] = json!(uuid::Uuid::now_v7());
    assert_eq!(
        post_sale(&app, &s.shop.seller, body).await.status,
        StatusCode::NOT_FOUND
    );
}
