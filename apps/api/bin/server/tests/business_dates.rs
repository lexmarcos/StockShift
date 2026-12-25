//! Sales and fiado payments typed in days later, over HTTP: the day they
//! happened is accepted, returned, judges the rules and orders the
//! listings; the record instant stays the clock's.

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

use support::catalog::expect;
use support::fiado::{account, allocation_rows, fiado, paid, pay_customer, payment_body};
use support::inventory::{app_at, codes_of, entry_body, post_entry, utc};
use support::sales::{customer_id, pay, post_sale, sale_body, sales_shop, sell};
use support::team::get;

/// `body` with `field` set.
fn with(mut body: Value, field: &str, value: Value) -> Value {
    body.as_object_mut()
        .unwrap()
        .insert(field.to_owned(), value);
    body
}

fn sale_on(store: &str, code: &str, day: &str) -> Value {
    let body = sale_body(store, &[code], json!([pay("pix", 15990)]));
    with(body, "sold_on", json!(day))
}

/// Every sale's `sold_on`, following the cursor.
async fn listed_days(app: &Router, cookie: &str) -> Vec<String> {
    let (mut days, mut path) = (Vec::new(), "/sales".to_owned());
    loop {
        let page = expect(&get(app, &path, cookie).await, StatusCode::OK);
        let items = page["items"].as_array().unwrap();
        days.extend(
            items
                .iter()
                .map(|s| s["sold_on"].as_str().unwrap().to_owned()),
        );
        let Some(next) = page["next_cursor"].as_str() else {
            return days;
        };
        path = format!("/sales?cursor={next}");
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_sale_typed_in_late_has_the_day_it_was_made(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 25, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 3).await;
    let (seller, natal) = (shop.x.s.shop.seller.as_str(), shop.x.s.natal.as_str());
    let codes = &shop.natal_codes;
    let today = sell(&app, seller, natal, &[&codes[0]]).await;
    assert_eq!(today["sold_on"], "2026-12-25", "absent = the clock's day");

    let body = sale_on(natal, &codes[1], "2026-10-27");
    let late = expect(
        &post_sale(&app, seller, body.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(late["sold_on"], "2026-10-27");
    assert_eq!(
        late["sold_at"], "2026-12-25T15:00:00Z",
        "when it was recorded"
    );
    // Repeated three days later, its date is over 60 days back: still that sale.
    let later = app_at(pool, utc(2026, Month::December, 28, (15, 0, 0)));
    let again = expect(&post_sale(&later, seller, body).await, StatusCode::OK);
    assert_eq!(again["id"], late["id"]);
    assert_eq!(again["sold_on"], "2026-10-27");

    for (day, says) in [
        (
            "2026-12-26",
            "sold_on is 2026-12-26; it must be between 2026-10-26 (60 days back) and 2026-12-25 (today)",
        ),
        ("2026-10-25", "sold_on is 2026-10-25"),
        (
            "25/12/2026",
            r#"sold_on \"25/12/2026\" is not a date in YYYY-MM-DD form"#,
        ),
    ] {
        let refused = post_sale(&app, seller, sale_on(natal, &codes[2], day)).await;
        assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{day}");
        assert!(refused.body.contains(says), "{}", refused.body);
    }
}

/// 32 sales recorded in turn on alternating days: the pages list whole days,
/// the latest first, with no sale lost or repeated between them.
#[sqlx::test(migrations = "../../migrations")]
async fn the_list_is_ordered_by_the_day_across_pages(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 25, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 32).await;
    let (seller, natal) = (shop.x.s.shop.seller.as_str(), shop.x.s.natal.as_str());
    for (n, code) in shop.natal_codes.iter().enumerate() {
        let day = if n % 2 == 0 {
            "2026-12-20"
        } else {
            "2026-12-24"
        };
        let made = post_sale(&app, seller, sale_on(natal, code, day)).await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
    }
    let mut expected = vec!["2026-12-24"; 16];
    expected.extend(["2026-12-20"; 16]);
    assert_eq!(listed_days(&app, seller).await, expected);
}

/// The lot expired on the 10th: gone for a sale today, fine for one made on
/// the 9th, on the selling screen and in the sale.
#[sqlx::test(migrations = "../../migrations")]
async fn expiry_follows_the_day_of_the_sale(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 8, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let (s, seller) = (&shop.x.s, shop.x.s.shop.seller.as_str());
    let body = entry_body(&s.natal, &shop.variant, 1, Some("2026-12-10"));
    let entry = expect(
        &post_entry(&app, &s.shop.operator, body).await,
        StatusCode::CREATED,
    );
    let code = codes_of(&entry).remove(0);
    let app = app_at(pool, utc(2026, Month::December, 12, (15, 0, 0)));
    let scanned = |on: &'static str| {
        let path = format!("/sales/units/{code}?store_id={}{on}", s.natal);
        let app = &app;
        async move { get(app, &path, seller).await }
    };
    let now = expect(&scanned("").await, StatusCode::OK);
    assert_eq!(now["refusal"], "expired on 2026-12-10");
    let then = expect(&scanned("&sold_on=2026-12-09").await, StatusCode::OK);
    assert_eq!(
        (&then["sellable"], &then["refusal"]),
        (&json!(true), &Value::Null)
    );
    let ahead = scanned("&sold_on=2026-12-13").await;
    assert_eq!(ahead.status, StatusCode::UNPROCESSABLE_ENTITY);

    let refused = post_sale(&app, seller, sale_on(&s.natal, &code, "2026-12-11")).await;
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    assert!(refused.body.contains("expired on 2026-12-10"));
    let sold = post_sale(&app, seller, sale_on(&s.natal, &code, "2026-12-09")).await;
    assert_eq!(sold.status, StatusCode::CREATED, "{}", sold.body);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_late_payment_settles_what_was_owed_then(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 25, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 2).await;
    let (seller, natal) = (shop.x.s.shop.seller.as_str(), shop.x.s.natal.as_str());
    let maria = customer_id(&app, seller, "Maria").await;
    // Made on the 1st with the first due date already behind today: allowed,
    // and late. A second sale is from today.
    let on_fiado = |code: &str, first: &str| {
        let body = sale_body(natal, &[code], json!([fiado(15990, 1, first)]));
        with(body, "customer_id", json!(maria))
    };
    let first = with(
        on_fiado(&shop.natal_codes[0], "2026-12-10"),
        "sold_on",
        json!("2026-12-01"),
    );
    let first = expect(&post_sale(&app, seller, first).await, StatusCode::CREATED);
    assert_eq!(first["fiado"]["installments"][0]["state"], "late");
    let second = on_fiado(&shop.natal_codes[1], "2027-01-10");
    expect(&post_sale(&app, seller, second).await, StatusCode::CREATED);

    let on =
        |cents: i64, day: &str| with(payment_body(natal, "pix", cents), "received_on", json!(day));
    let over = pay_customer(&app, seller, &maria, on(15991, "2026-12-15")).await;
    assert_eq!(over.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        over.body.contains(
            "a payment of 15991 cents on 2026-12-15 is more than the 15990 cents owed of sales made until then"
        ),
        "{}",
        over.body
    );
    let ahead = pay_customer(&app, seller, &maria, on(100, "2026-12-26")).await;
    assert_eq!(ahead.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        ahead.body.contains("received_on is 2026-12-26"),
        "{}",
        ahead.body
    );

    let today = paid(&app, seller, (&maria, natal), 1000).await;
    assert_eq!(today["received_on"], "2026-12-25");
    let body = on(5000, "2026-10-27");
    let before_the_debt = pay_customer(&app, seller, &maria, body).await;
    assert_eq!(before_the_debt.status, StatusCode::UNPROCESSABLE_ENTITY);
    let body = on(5000, "2026-12-15");
    let late = expect(
        &pay_customer(&app, seller, &maria, body.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(late["received_on"], "2026-12-15");
    assert_eq!(late["received_at"], "2026-12-25T15:00:00Z");
    assert_eq!(allocation_rows(&late), [(1, 5000)]);
    let much_later = app_at(pool, utc(2027, Month::January, 10, (15, 0, 0)));
    let again = expect(
        &pay_customer(&much_later, seller, &maria, body).await,
        StatusCode::OK,
    );
    assert_eq!(
        (&again["id"], &again["received_on"]),
        (&late["id"], &late["received_on"])
    );

    let mine = expect(&account(&app, seller, &maria).await, StatusCode::OK);
    let days: Vec<&Value> = mine["payments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| &p["received_on"])
        .collect();
    assert_eq!(
        days,
        ["2026-12-25", "2026-12-15"],
        "by day, though recorded after"
    );
    assert_eq!(mine["installments"][0]["sold_on"], "2026-12-01");
}
