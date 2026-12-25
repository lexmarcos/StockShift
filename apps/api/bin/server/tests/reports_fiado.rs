//! `GET /reports/fiado`: who owes what on 2027-03-10, worked out by hand,
//! and its agreement with `/receivables/late` and the customers' accounts.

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

use support::catalog::{expect, id_of};
use support::fiado::{account, late_list, paid, sell_on_fiado};
use support::inventory::{app_at, receive, utc};
use support::reports::{column, report};
use support::sales::{Shop, cancel, customer_id, sales_shop};

const PRICE: i64 = 15990;

struct Debts {
    app: Router,
    shop: Shop,
    /// Ana, Fay, Bia, Caio, Eva and Davi, in no order of what they owe.
    customers: Vec<(&'static str, String)>,
}

/// Each bought one unit in Natal, all on fiado:
/// - Fay, due on Jan 20: 159,90 late;
/// - Ana, 3 × 53,30 due on Feb 10, March 10 (today) and April 10, 20,00
///   paid: 33,30 late, 53,30 due today, 53,30 later. She also owes 159,90
///   in Janduís, due on April 1;
/// - Bia, due on March 16 (the last of the next 7 days);
/// - Caio, due on March 17 (the day after them);
/// - Davi, due on Feb 10, paid; Eva, due on Feb 5, whose sale was cancelled:
///   neither owes anything.
async fn debts(pool: &PgPool) -> Debts {
    let shop = sales_shop(&support::app(pool.clone()), "acme", 6).await;
    let app = app_at(pool.clone(), utc(2027, Month::January, 10, (15, 0, 0)));
    let (owner, natal, jandu) = (&shop.x.s.shop.owner, &shop.x.s.natal, &shop.x.s.jandu);
    let mut customers = Vec::new();
    let plans = [
        ("Ana", 3, "2027-02-10"),
        ("Fay", 1, "2027-01-20"),
        ("Bia", 1, "2027-03-16"),
        ("Caio", 1, "2027-03-17"),
        ("Eva", 1, "2027-02-05"),
        ("Davi", 1, "2027-02-10"),
    ];
    for ((name, count, first), code) in plans.into_iter().zip(&shop.natal_codes) {
        let id = customer_id(&app, owner, name).await;
        let (place, terms) = (
            (natal.as_str(), &[code.as_str()][..]),
            (PRICE, count, first),
        );
        let sale = sell_on_fiado(&app, owner, place, &id, terms).await;
        if name == "Eva" {
            let gone = cancel(&app, owner, &id_of(&sale), json!([])).await;
            expect(&gone, StatusCode::OK);
        }
        customers.push((name, id));
    }
    paid(&app, owner, (&customers[5].1, natal), PRICE).await;
    paid(&app, owner, (&customers[0].1, natal), 2000).await;
    let codes = receive(&app, owner, jandu, &shop.variant, 1).await;
    let there = (jandu.as_str(), &[codes[0].as_str()][..]);
    let terms = (PRICE, 1, "2027-04-01");
    sell_on_fiado(&app, owner, there, &customers[0].1, terms).await;
    let app = app_at(pool.clone(), utc(2027, Month::March, 10, (15, 0, 0)));
    Debts {
        app,
        shop,
        customers,
    }
}

fn totals(report: &Value) -> Value {
    json!([
        report["balance_cents"],
        report["late_cents"],
        report["due_soon_cents"]
    ])
}

/// [name, balance, late, late installments, oldest late, days late, next].
fn rows(report: &Value) -> Vec<Value> {
    let fields = [
        "balance_cents",
        "late_cents",
        "late_installments",
        "oldest_due_on",
        "days_late",
        "next_due_on",
    ];
    let row = |item: &Value| {
        let mut row = vec![item["customer"]["name"].clone()];
        row.extend(fields.map(|field| item[field].clone()));
        Value::Array(row)
    };
    report["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(row)
        .collect()
}

/// The manager works in Natal only: Ana's debt in Janduís is not there.
#[sqlx::test(migrations = "../../migrations")]
async fn who_owes_comes_late_first_then_soonest(pool: PgPool) {
    let x = debts(&pool).await;
    let natal = report(&x.app, &x.shop.x.s.shop.manager, "/reports/fiado").await;
    assert_eq!(
        rows(&natal),
        [
            json!(["Fay", PRICE, PRICE, 1, "2027-01-20", 49, null]),
            json!(["Ana", 13990, 3330, 1, "2027-02-10", 28, "2027-03-10"]),
            json!(["Bia", PRICE, 0, 0, null, 0, "2027-03-16"]),
            json!(["Caio", PRICE, 0, 0, null, 0, "2027-03-17"]),
        ]
    );
    assert_eq!(totals(&natal), json!([61960, 19320, 21320]));
    assert_eq!(
        natal["due_soon"],
        json!({ "from": "2027-03-10", "to": "2027-03-16" })
    );
    assert_eq!(natal["next_cursor"], Value::Null);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_store_filter_keeps_only_what_is_owed_there(pool: PgPool) {
    let x = debts(&pool).await;
    let (owner, s) = (&x.shop.x.s.shop.owner, &x.shop.x.s);
    let all = report(&x.app, owner, "/reports/fiado").await;
    assert_eq!(totals(&all), json!([61960 + PRICE, 19320, 21320]));
    let natal = format!("/reports/fiado?store_id={}", s.natal);
    let natal = report(&x.app, owner, &natal).await;
    assert_eq!(totals(&natal), json!([61960, 19320, 21320]));
    let jandu = format!("/reports/fiado?store_id={}", s.jandu);
    let jandu = report(&x.app, owner, &jandu).await;
    assert_eq!(
        rows(&jandu),
        [json!(["Ana", PRICE, 0, 0, null, 0, "2027-04-01"])]
    );
}

/// One definition of owed and late: the report, the late list and every
/// account say the same of the same people.
#[sqlx::test(migrations = "../../migrations")]
async fn the_report_agrees_with_the_late_list_and_the_accounts(pool: PgPool) {
    let x = debts(&pool).await;
    for reader in [&x.shop.x.s.shop.owner, &x.shop.x.s.shop.manager] {
        let fiado = report(&x.app, reader, "/reports/fiado").await;
        let late = expect(&late_list(&x.app, reader).await, StatusCode::OK);
        let listed = late["items"].as_array().unwrap();
        assert_eq!(listed.len(), 2);
        for (item, late) in fiado["items"].as_array().unwrap().iter().zip(listed) {
            for (field, value) in late.as_object().unwrap() {
                assert_eq!(&item[field], value, "{field}");
            }
        }
        let (mut balance, mut overdue) = (0, 0);
        for (name, id) in &x.customers {
            let account = expect(&account(&x.app, reader, id).await, StatusCode::OK);
            balance += account["balance_cents"].as_i64().unwrap();
            overdue += account["late_cents"].as_i64().unwrap();
            let owes = column(&fiado, "/items", "/customer/name").contains(&json!(name));
            assert_eq!(owes, account["balance_cents"] != 0, "{name}");
        }
        assert_eq!(
            json!([balance, overdue]),
            json!([fiado["balance_cents"], fiado["late_cents"]])
        );
    }
}

/// 31 people, one a day: 30 and then the last, the totals the same on both.
#[sqlx::test(migrations = "../../migrations")]
async fn customers_come_30_at_a_time(pool: PgPool) {
    let shop = sales_shop(&support::app(pool.clone()), "acme", 31).await;
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let (seller, natal) = (&shop.x.s.shop.manager, shop.x.s.natal.as_str());
    let mut names = Vec::new();
    for (n, code) in shop.natal_codes.iter().enumerate() {
        let name = format!("Cliente {n}");
        let id = customer_id(&app, seller, &name).await;
        let due = kernel::calendar_date::parse("2027-03-10").unwrap()
            + time::Duration::days(i64::try_from(n).unwrap());
        let terms = (PRICE, 1, &*kernel::calendar_date::format(due));
        sell_on_fiado(&app, seller, (natal, &[code.as_str()]), &id, terms).await;
        names.push(json!(name));
    }
    let first = report(&app, seller, "/reports/fiado").await;
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = report(&app, seller, &format!("/reports/fiado?cursor={cursor}")).await;
    let mut seen = column(&first, "/items", "/customer/name");
    assert_eq!(seen.len(), 30);
    seen.extend(column(&second, "/items", "/customer/name"));
    assert_eq!(seen, names);
    assert_eq!(second["next_cursor"], Value::Null);
    assert_eq!(totals(&first), json!([31 * PRICE, 0, 7 * PRICE]));
    assert_eq!(totals(&second), totals(&first));
}
