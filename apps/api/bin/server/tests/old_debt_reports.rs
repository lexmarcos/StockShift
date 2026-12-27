//! Old debts where money is added up: the late list, the fiado report and
//! the accounts agree on what is owed and late; and recording one sells
//! nothing: no sale, profit or stock moves, only its payments come in.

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
use support::inventory::{app_at, utc};
use support::old_debts::{card, owed, recorded, void_old_debt};
use support::reports::{column, every_report, report};
use support::sales::{Shop, customer_id, sales_shop, sell};

/// On December 20, 2026 in Natal, all but Lia's recorded on the 10th:
/// - Ana: 30,00 due on the 15th (5 days late), and an installment of 100,00
///   due on the 12th (8 days late);
/// - Bia: 40,00 due on the 11th (9 days late), 10,00 of it paid;
/// - Caio: 50,00 without a deadline;
/// - Davi: 60,00 due on the 26th, the last of the next 7 days;
/// - Eva: 70,00 due on the 11th, voided; Fay: 80,00 due then, paid.
async fn debts(pool: &PgPool) -> (Router, Shop, Vec<String>) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let manager = &s.shop.manager;
    let cards = [
        ("Ana", 3000, Some("2026-12-15")),
        ("Bia", 4000, Some("2026-12-11")),
        ("Caio", 5000, None),
        ("Davi", 6000, Some("2026-12-26")),
        ("Eva", 7000, Some("2026-12-11")),
        ("Fay", 8000, Some("2026-12-11")),
    ];
    let (mut people, mut cards_of) = (Vec::new(), Vec::new());
    for (name, cents, due_on) in cards {
        let id = customer_id(&app, manager, name).await;
        let debt = recorded(&app, manager, &id, owed(&s.natal, cents, due_on)).await;
        cards_of.push(id_of(&debt));
        people.push(id);
    }
    let eva = (people[4].as_str(), cards_of[4].as_str());
    expect(
        &void_old_debt(&app, manager, eva, None).await,
        StatusCode::OK,
    );
    paid(&app, manager, (&people[1], &s.natal), 1000).await;
    paid(&app, manager, (&people[5], &s.natal), 8000).await;
    let code = shop.natal_codes[0].as_str();
    let terms = (10000, 1, "2026-12-12");
    sell_on_fiado(&app, manager, (&s.natal, &[code]), &people[0], terms).await;
    let app = app_at(pool.clone(), utc(2026, Month::December, 20, (15, 0, 0)));
    (app, shop, people)
}

fn row(item: &Value) -> Value {
    json!([
        item["customer"]["name"],
        item["balance_cents"],
        item["late_cents"],
        item["late_installments"],
        item["late_old_debts"],
        item["oldest_due_on"],
        item["days_late"],
    ])
}

#[sqlx::test(migrations = "../../migrations")]
async fn old_debts_count_as_owed_and_late(pool: PgPool) {
    let (app, shop, people) = debts(&pool).await;
    let manager = &shop.x.s.shop.manager;
    let late = expect(&late_list(&app, manager).await, StatusCode::OK);
    let late = late["items"].as_array().unwrap();
    let overdue = [
        json!(["Bia", 3000, 3000, 0, 1, "2026-12-11", 9]),
        json!(["Ana", 13000, 13000, 1, 1, "2026-12-12", 8]),
    ];
    assert_eq!(late.iter().map(row).collect::<Vec<_>>(), overdue);

    let fiado = report(&app, manager, "/reports/fiado").await;
    let items = fiado["items"].as_array().unwrap();
    assert_eq!(items[..2].iter().map(row).collect::<Vec<_>>(), overdue);
    assert_eq!(
        column(&fiado, "/items", "/customer/name"),
        ["Bia", "Ana", "Davi", "Caio"],
        "late first, then the next deadline; none at all comes last"
    );
    assert_eq!(items[3]["next_due_on"], Value::Null);
    assert_eq!(items[3]["oldest_due_on"], Value::Null);
    assert_eq!(
        json!([
            fiado["balance_cents"],
            fiado["late_cents"],
            fiado["due_soon_cents"]
        ]),
        json!([3000 + 13000 + 6000 + 5000, 16000, 6000])
    );
    let (mut balance, mut overdue) = (0, 0);
    for id in &people {
        let mine = expect(&account(&app, manager, id).await, StatusCode::OK);
        balance += mine["balance_cents"].as_i64().unwrap();
        overdue += mine["late_cents"].as_i64().unwrap();
    }
    assert_eq!(
        json!([balance, overdue]),
        json!([fiado["balance_cents"], fiado["late_cents"]])
    );
    let bia = expect(&account(&app, manager, &people[1]).await, StatusCode::OK);
    let shown = &bia["old_debts"][0];
    assert_eq!(
        json!([shown["state"], shown["days_late"], shown["open_cents"]]),
        json!(["late", 9, 3000])
    );
    let jandu = format!("/reports/fiado?store_id={}", shop.x.s.jandu);
    let jandu = report(&app, &shop.x.s.shop.owner, &jandu).await;
    assert_eq!(jandu["balance_cents"], 0, "all of it is owed in Natal");
}

/// Every report but fiado is the same before and after; then the payment is
/// money received from fiado, still with nothing more sold.
#[sqlx::test(migrations = "../../migrations")]
async fn an_old_debt_sells_nothing_and_its_payment_is_received(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 3).await;
    let s = &shop.x.s;
    let manager = &s.shop.manager;
    sell(&app, manager, &s.natal, &[&shop.natal_codes[0]]).await;
    let maria = customer_id(&app, manager, "Maria").await;
    let read = async || {
        let mut seen = Vec::new();
        for path in every_report("2026-01-01", "2026-12-10") {
            if !path.starts_with("/reports/fiado") {
                seen.push(report(&app, manager, &path).await);
            }
        }
        seen.push(report(&app, manager, "/stock/overview").await);
        seen.push(report(&app, manager, "/sales").await);
        seen
    };
    let before = read().await;
    assert_eq!(before[0]["current"]["sold_cents"], 15990);
    recorded(&app, manager, &maria, card(&s.natal)).await;
    assert_eq!(read().await, before);

    paid(&app, manager, (&maria, &s.natal), 3000).await;
    let after = read().await;
    let mut month = after[0].clone();
    let received = month["current"]["received"].take();
    assert_eq!(
        json!([
            received["total_cents"],
            received["from_sales_cents"],
            received["from_fiado_cents"]
        ]),
        json!([15990 + 3000, 15990, 3000])
    );
    month["current"]["received"] = before[0]["current"]["received"].clone();
    assert_eq!(month, before[0], "only what was received changed");
    assert_eq!(after[1..], before[1..]);
}
