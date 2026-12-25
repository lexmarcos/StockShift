//! The stock reports, worked out by hand: `GET /reports/expiring` (groups
//! and their edges, reserved units), `/reports/stock-value` (cost and price
//! by store and brand, expired and in transit apart) and `/reports/losses`
//! (write-offs by reason, by their day in Fortaleza).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::{Duration, Month};

mod support;

use support::catalog::expect;
use support::inventory::{
    app_at, product_variant, put, receive, stores, unit, utc, write_off, write_off_body,
};
use support::links::{link_body, link_shop, post_link};
use support::moves::{complete, transfer};
use support::reports::{branded, column, receive_at, report, rewrite};
use support::sales::sales_shop;

/// [group, days left, expiry, units, reserved, cost] per lot.
fn lots(report: &Value) -> Vec<Value> {
    let row = |item: &Value| {
        json!([
            item["group"],
            item["days_left"],
            item["lot"]["expires_on"],
            item["stock"]["units"],
            item["stock"]["reserved_units"],
            item["stock"]["cost_cents"],
        ])
    };
    report["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(row)
        .collect()
}

/// [units, reserved, cost] of the four groups.
fn groups(report: &Value) -> Value {
    let names = column(report, "/groups", "/group");
    assert_eq!(
        json!(names),
        json!([
            "expired",
            "within_30_days",
            "within_60_days",
            "within_90_days"
        ])
    );
    let totals = column(report, "/groups", "/total");
    let row = |t: &Value| json!([t["units"], t["reserved_units"], t["cost_cents"]]);
    totals.iter().map(row).collect()
}

/// Seen on 2026-03-10 (`links::t0`): a lot on each edge of each group, one
/// past the 90 days, one without expiry, and two units on their way out of
/// Natal. A payment link holds one of the two units of the 30-day edge.
#[sqlx::test(migrations = "../../migrations")]
async fn lots_are_grouped_by_how_soon_they_expire(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let (app, s) = (x.app(Duration::ZERO), &x.shop.x.s);
    let (owner, natal, variant) = (&s.shop.owner, x.natal(), x.shop.variant.as_str());
    let mut edge = Vec::new();
    for (expires_on, quantity) in [
        ("2026-03-09", 2),
        ("2026-03-10", 1),
        ("2026-04-09", 2), // 30 days
        ("2026-04-10", 1),
        ("2026-05-09", 1), // 60 days
        ("2026-05-10", 1),
        ("2026-06-08", 1), // 90 days
        ("2026-06-09", 5),
    ] {
        let place = (natal, variant);
        let codes = receive_at(&app, owner, place, (quantity, 100), Some(expires_on)).await;
        if expires_on == "2026-04-09" {
            edge = codes;
        }
    }
    let gone = receive_at(&app, owner, (natal, variant), (2, 100), Some("2026-03-20")).await;
    let gone: Vec<&str> = gone.iter().map(String::as_str).collect();
    transfer(&app, owner, (natal, &s.jandu), &gone).await;
    let link = post_link(&app, x.seller(), link_body(natal, &[&edge[0]])).await;
    expect(&link, StatusCode::CREATED);

    let seen = report(&app, owner, "/reports/expiring").await;
    assert_eq!(seen["today"], "2026-03-10");
    assert_eq!(
        lots(&seen),
        [
            json!(["expired", -1, "2026-03-09", 2, 0, 200]),
            json!(["within_30_days", 0, "2026-03-10", 1, 0, 100]),
            json!(["within_30_days", 30, "2026-04-09", 2, 1, 200]),
            json!(["within_60_days", 31, "2026-04-10", 1, 0, 100]),
            json!(["within_60_days", 60, "2026-05-09", 1, 0, 100]),
            json!(["within_90_days", 61, "2026-05-10", 1, 0, 100]),
            json!(["within_90_days", 90, "2026-06-08", 1, 0, 100]),
        ]
    );
    assert_eq!(
        groups(&seen),
        json!([[2, 0, 200], [3, 1, 300], [2, 0, 200], [2, 0, 200]])
    );
    // A day later the link let go of its unit, and every edge moved a lot.
    let later = report(&x.app(Duration::hours(25)), owner, "/reports/expiring").await;
    assert_eq!(
        groups(&later),
        json!([[3, 0, 300], [3, 0, 300], [2, 0, 200], [6, 0, 600]])
    );
    let jandu = format!("/reports/expiring?store_id={}", s.jandu);
    let there = report(&app, owner, &jandu).await;
    assert_eq!(lots(&there), Vec::<Value>::new(), "on the way isn't there");
}

/// 31 lots, one a day: 30 and then the last, the groups the same on both.
#[sqlx::test(migrations = "../../migrations")]
async fn lots_come_30_at_a_time(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let s = stores(&app, "acme").await;
    let owner = &s.shop.owner;
    let variant = product_variant(&app, owner, "Kaiak", 15990).await;
    let today = kernel::calendar_date::parse("2027-03-10").unwrap();
    for days in 0..31 {
        let day = kernel::calendar_date::format(today + Duration::days(days));
        receive_at(&app, owner, (&s.natal, &variant), (1, 100), Some(&day)).await;
    }
    let first = report(&app, owner, "/reports/expiring").await;
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = report(&app, owner, &format!("/reports/expiring?cursor={cursor}")).await;
    assert_eq!(second["next_cursor"], Value::Null);
    let mut seen = column(&first, "/items", "/days_left");
    assert_eq!(seen.len(), 30);
    seen.extend(column(&second, "/items", "/days_left"));
    assert_eq!(json!(seen), json!((0..31).collect::<Vec<i64>>()));
    assert_eq!(first["groups"], second["groups"]);
    assert_eq!(first["groups"][1]["total"]["units"], 31);
}

/// [units, cost, price, unpriced] of sellable, expired and in transit.
fn worth(worth: &Value) -> Value {
    ["sellable", "expired", "in_transit"]
        .iter()
        .map(|part| {
            let part = &worth[part];
            json!([
                part["units"],
                part["cost_cents"],
                part["price_cents"],
                part["unpriced_units"]
            ])
        })
        .collect()
}

/// (name, worth) of each store or brand.
fn worths(report: &Value, list: &str, name: &str) -> Vec<Value> {
    let items = report[list].as_array().unwrap();
    let row = |item: &Value| {
        let name = item.pointer(name).cloned().unwrap_or(Value::Null);
        json!([name, worth(&item["worth"])])
    };
    items.iter().map(row).collect()
}

/// Natal holds 3 Essencial (Natura, 100,00, cost 60,00), 1 of them expired,
/// and 2 Amostra (no brand, price 0, cost 1,00); 2 more Essencial are on
/// their way to Janduís, where one costs 80,00 to buy. Janduís holds 1.
#[sqlx::test(migrations = "../../migrations")]
async fn stock_is_worth_its_cost_and_its_price_today(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let (owner, natal, jandu) = (&s.shop.owner, s.natal.as_str(), s.jandu.as_str());
    let kaiak = [shop.natal_codes[0].as_str()];
    let lost = write_off(&app, owner, write_off_body(natal, &kaiak, "lost")).await;
    expect(&lost, StatusCode::CREATED);
    let essencial = branded(&app, owner, "Essencial", 10000, "Natura").await;
    let amostra = product_variant(&app, owner, "Amostra", 0).await;
    receive_at(
        &app,
        owner,
        (natal, &essencial),
        (2, 6000),
        Some("2027-03-10"),
    )
    .await;
    receive_at(
        &app,
        owner,
        (natal, &essencial),
        (1, 6000),
        Some("2027-03-09"),
    )
    .await;
    receive_at(&app, owner, (natal, &amostra), (2, 100), None).await;
    let sent = receive_at(&app, owner, (natal, &essencial), (2, 6000), None).await;
    let sent: Vec<&str> = sent.iter().map(String::as_str).collect();
    transfer(&app, owner, (natal, jandu), &sent).await;
    receive_at(&app, owner, (jandu, &essencial), (1, 6000), None).await;
    let price = format!("/stores/{jandu}/prices/{essencial}");
    let priced = put(&app, owner, &price, json!({ "sale_price_cents": 8000 })).await;
    assert!(priced.status.is_success(), "{}", priced.body);

    let all = report(&app, owner, "/reports/stock-value").await;
    let none = json!([0, 0, 0, 0]);
    let in_natal = json!([[4, 12200, 20000, 2], [1, 6000, 10000, 0], none]);
    let in_jandu = json!([[1, 6000, 8000, 0], none, [2, 12000, 16000, 0]]);
    assert_eq!(
        worth(&all["total"]),
        json!([
            [5, 18200, 28000, 2],
            [1, 6000, 10000, 0],
            [2, 12000, 16000, 0]
        ])
    );
    assert_eq!(
        worths(&all, "by_store", "/store/name"),
        [json!(["Janduís", in_jandu]), json!(["Natal", in_natal])]
    );
    assert_eq!(
        worths(&all, "by_brand", "/brand/name"),
        [
            json!([
                "Natura",
                [
                    [3, 18000, 28000, 0],
                    [1, 6000, 10000, 0],
                    [2, 12000, 16000, 0]
                ]
            ]),
            json!([null, [[2, 200, 0, 2], none, none]]),
        ]
    );
    // The manager works in Natal: what left for Janduís is no longer theirs.
    let manager = report(&app, &s.shop.manager, "/reports/stock-value").await;
    assert_eq!(worth(&manager["total"]), in_natal);
    let there = format!("/reports/stock-value?store_id={jandu}");
    let there = report(&app, owner, &there).await;
    assert_eq!(worth(&there["total"]), in_jandu);
    assert_eq!(column(&there, "/by_store", "/store/name"), ["Janduís"]);
}

/// March 2027: 2 damaged (on the 1st), 1 gift, 1 own use, and 1 lost in a
/// transfer. The unit written off at 02:30 UTC on March 1 left on February
/// 28 in Fortaleza; an old write-off without `judged_at` counts by when it
/// was recorded.
#[sqlx::test(migrations = "../../migrations")]
async fn losses_are_by_reason_and_by_day(pool: PgPool) {
    let march = app_at(pool.clone(), utc(2027, Month::March, 10, (15, 0, 0)));
    let s = stores(&march, "acme").await;
    let (owner, natal) = (&s.shop.owner, s.natal.as_str());
    let variant = product_variant(&march, owner, "Kaiak", 15990).await;
    let codes = receive(&march, owner, natal, &variant, 7).await; // 49,90 each
    let off = async |at, codes: &[&str], reason: &str| {
        let app = app_at(pool.clone(), at);
        let reply = write_off(&app, owner, write_off_body(natal, codes, reason)).await;
        expect(&reply, StatusCode::CREATED)
    };
    let march_1 = |h, m| utc(2027, Month::March, 1, (h, m, 0));
    off(march_1(2, 30), &[&codes[0]], "expired").await;
    off(march_1(3, 0), &[&codes[1], &codes[2]], "damaged").await;
    let noon = utc(2027, Month::March, 10, (15, 0, 0));
    off(noon, &[&codes[3]], "gift").await;
    off(noon, &[&codes[4]], "own_use").await;
    let old = off(noon, &[&codes[5]], "expired").await;
    let old = old["id"].as_str().unwrap();
    rewrite(
        &pool,
        format!(
            "UPDATE write_offs SET judged_at = NULL, created_at = '2027-01-15T15:00:00Z'
             WHERE id = '{old}'"
        ),
    )
    .await;
    let trip = transfer(&march, owner, (natal, &s.jandu), &[&codes[6]]).await;
    let closed = complete(&march, owner, &trip, Some("lost")).await;
    expect(&closed, StatusCode::OK);
    let lost = expect(&unit(&march, owner, &codes[6]).await, StatusCode::OK);
    assert_eq!(lost["status"], "written_off");
    // The database stamps a transfer's own write-off with its clock, not ours.
    let march_10 = "UPDATE write_offs SET judged_at = '2027-03-10T15:00:00Z' WHERE reason = 'lost'";
    rewrite(&pool, march_10.to_owned()).await;

    let read = async |query: &str| report(&march, owner, &format!("/reports/losses?{query}")).await;
    let march_2027 = read("from=2027-03-01&to=2027-03-31").await;
    assert_eq!(
        march_2027["period"],
        json!({ "from": "2027-03-01", "to": "2027-03-31" })
    );
    let reasons: Vec<Value> = march_2027["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            json!([
                r["reason"],
                r["is_loss"],
                r["total"]["units"],
                r["total"]["cost_cents"]
            ])
        })
        .collect();
    assert_eq!(
        reasons,
        [
            json!(["damaged", true, 2, 9980]),
            json!(["expired", true, 0, 0]),
            json!(["gift", false, 1, 4990]),
            json!(["own_use", false, 1, 4990]),
            json!(["lost", true, 1, 4990]),
            json!(["other", true, 0, 0]),
        ]
    );
    assert_eq!(
        march_2027["lost"],
        json!({ "units": 3, "cost_cents": 14970 })
    );
    assert_eq!(
        march_2027["given_or_used"],
        json!({ "units": 2, "cost_cents": 9980 })
    );
    let expired = json!({ "units": 1, "cost_cents": 4990 });
    let nothing = json!({ "units": 0, "cost_cents": 0 });
    for (query, lost) in [
        ("from=2027-02-28&to=2027-02-28", &expired),
        ("from=2027-01-15&to=2027-01-15", &expired),
        ("from=2027-01-16&to=2027-02-27", &nothing),
    ] {
        assert_eq!(&read(query).await["lost"], lost, "{query}");
    }
}
