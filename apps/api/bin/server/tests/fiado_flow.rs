//! Fiado over HTTP: part of a sale paid later in monthly installments by a
//! customer, who pays in any amount (settling the oldest first); her
//! account, the late list judged on the API clock's date in
//! America/Fortaleza, and cancelling a sale with fiado (refunding what was
//! received, installments voided).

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

use support::catalog::{act, expect, id_of};
use support::fiado::{
    account, allocation_rows, fiado, installment_rows, late_list, paid, pay_customer, payment_body,
    sell_on_fiado,
};
use support::inventory::{app_at, utc};
use support::sales::{cancel, customer_id, pay, post_sale, sale_body, sales_shop, show_sale};
use support::team::get;

fn row(n: i64, due: &str, amount: i64, paid: i64, state: &str) -> (i64, String, i64, i64, String) {
    (n, due.to_owned(), amount, paid, state.to_owned())
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_fiado_sale_becomes_installments_paid_oldest_first(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let codes: Vec<&str> = shop.natal_codes.iter().map(String::as_str).collect();
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    // 2 × 159,90 = 319,80: 100,00 by pix, 219,80 on fiado in 3 from Jan 31.
    let sale = sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &codes),
        &maria,
        (21980, 3, "2027-01-31"),
    )
    .await;
    assert_eq!(
        installment_rows(&sale["fiado"]["installments"]),
        [
            row(1, "2027-01-31", 7326, 0, "open"),
            row(2, "2027-02-28", 7326, 0, "open"),
            row(3, "2027-03-31", 7328, 0, "open"),
        ],
        "same day or the month's end; the leftover cents on the last"
    );
    assert_eq!(
        (&sale["fiado"]["amount_cents"], &sale["fiado"]["open_cents"]),
        (&json!(21980), &json!(21980))
    );
    assert_eq!(sale["payments"][1]["method"], "fiado");
    let listed = expect(&get(&app, "/sales", &s.shop.seller).await, StatusCode::OK);
    assert_eq!(
        listed["items"][0]["fiado"],
        json!({ "amount_cents": 21980, "paid_cents": 0, "installment_count": 3 })
    );

    let body = payment_body(&s.natal, "pix", 10000);
    let receipt = expect(
        &pay_customer(&app, &s.shop.seller, &maria, body.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(allocation_rows(&receipt), [(1, 7326), (2, 2674)]);
    assert_eq!(receipt["received_by"]["display_name"], "Member");
    assert_eq!(receipt["store"]["id"], json!(s.natal));
    let again = expect(
        &pay_customer(&app, &s.shop.seller, &maria, body.clone()).await,
        StatusCode::OK,
    );
    assert_eq!(again["id"], receipt["id"], "same key, same payment");
    let ana = customer_id(&app, &s.shop.seller, "Ana").await;
    let reused = pay_customer(&app, &s.shop.seller, &ana, body).await;
    assert_eq!(reused.status, StatusCode::CONFLICT, "{}", reused.body);

    let over = pay_customer(
        &app,
        &s.shop.seller,
        &maria,
        payment_body(&s.natal, "cash", 11981),
    )
    .await;
    assert_eq!(
        over.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        over.body
    );
    assert!(
        over.body
            .contains("11981 cents is more than the 11980 cents"),
        "{}",
        over.body
    );

    let mine = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    assert_eq!(
        (&mine["balance_cents"], &mine["late_cents"]),
        (&json!(11980), &json!(0))
    );
    assert_eq!(
        installment_rows(&mine["installments"]),
        [
            row(1, "2027-01-31", 7326, 7326, "paid"),
            row(2, "2027-02-28", 7326, 2674, "open"),
            row(3, "2027-03-31", 7328, 0, "open"),
        ]
    );
    assert_eq!(mine["payments"][0]["id"], receipt["id"]);
    assert_eq!(mine["installments"][0]["sale_id"], sale["id"]);
    let shown = expect(
        &show_sale(&app, &s.shop.seller, &id_of(&sale)).await,
        StatusCode::OK,
    );
    assert_eq!(shown["fiado"]["paid_cents"], 10000);
    assert_eq!(shown["fiado"]["open_cents"], 11980);
}

#[sqlx::test(migrations = "../../migrations")]
async fn fiado_needs_a_customer_and_sane_terms(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let code = shop.natal_codes[0].as_str();
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let with_pix = |fiado_row: Value| json!([pay("pix", 5990), fiado_row]);
    let cases = [
        (
            with_pix(fiado(10000, 2, "2027-01-10")),
            None,
            "fiado needs a customer",
        ),
        (
            with_pix(fiado(10000, 2, "2026-12-09")),
            Some(&maria),
            "it must be between 2026-12-10 (the sale's date) and 2027-12-10",
        ),
        (
            with_pix(fiado(10000, 13, "2027-01-10")),
            Some(&maria),
            "installments.count must be 1..12, got 13",
        ),
        (
            json!([fiado(5990, 1, "2027-01-10"), fiado(10000, 2, "2027-01-10")]),
            Some(&maria),
            "2 fiado rows",
        ),
        (
            json!([{ "method": "pix", "amount_cents": 15990,
                     "installments": { "count": 2, "first_due_on": "2027-01-10" } }]),
            Some(&maria),
            "payments[0].installments only goes with method fiado",
        ),
    ];
    for (payments, customer, says) in cases {
        let mut body = sale_body(&s.natal, &[code], payments);
        body["customer_id"] = json!(customer);
        let refused = post_sale(&app, &s.shop.seller, body).await;
        assert_eq!(
            refused.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{}",
            refused.body
        );
        assert!(refused.body.contains(says), "{says}: {}", refused.body);
    }
    let path = format!("/customers/{maria}/archive");
    expect(&act(&app, &s.shop.seller, &path).await, StatusCode::OK);
    let mut body = sale_body(&s.natal, &[code], json!([fiado(15990, 2, "2027-01-10")]));
    body["customer_id"] = json!(maria);
    let archived = post_sale(&app, &s.shop.seller, body).await;
    assert_eq!(archived.status, StatusCode::CONFLICT, "{}", archived.body);
}

/// Late = due date before today in America/Fortaleza (UTC-3) on the API
/// clock: 2026-12-21 02:59:59Z is still Dec 20 there.
#[sqlx::test(migrations = "../../migrations")]
async fn late_is_judged_on_the_clocks_date_in_fortaleza(pool: PgPool) {
    let selling = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let on_time = app_at(pool.clone(), utc(2026, Month::December, 21, (2, 59, 59)));
    let late = app_at(pool.clone(), utc(2026, Month::December, 21, (3, 0, 0)));
    let much_later = app_at(pool, utc(2027, Month::February, 25, (12, 0, 0)));
    let shop = sales_shop(&selling, "acme", 1).await;
    let s = &shop.x.s;
    let maria = customer_id(&selling, &s.shop.seller, "Maria").await;
    let code = shop.natal_codes[0].as_str();
    sell_on_fiado(
        &selling,
        &s.shop.seller,
        (&s.natal, &[code]),
        &maria,
        (10000, 2, "2026-12-20"),
    )
    .await;

    let none = expect(&late_list(&on_time, &s.shop.seller).await, StatusCode::OK);
    assert_eq!(none["items"], json!([]), "due today is not late");
    let listed = expect(&late_list(&late, &s.shop.seller).await, StatusCode::OK);
    assert_eq!(
        listed["items"],
        json!([{ "customer": { "id": maria, "name": "Maria" }, "phone": null,
                 "balance_cents": 10000, "late_cents": 5000, "late_installments": 1,
                 "late_old_debts": 0,
                 "oldest_due_on": "2026-12-20", "days_late": 1 }])
    );
    let mine = expect(
        &account(&late, &s.shop.seller, &maria).await,
        StatusCode::OK,
    );
    assert_eq!(mine["late_cents"], 5000);
    assert_eq!(mine["installments"][0]["installment"]["days_late"], 1);
    assert_eq!(mine["installments"][0]["installment"]["state"], "late");

    let later = expect(
        &late_list(&much_later, &s.shop.seller).await,
        StatusCode::OK,
    );
    assert_eq!(
        (
            &later["items"][0]["late_installments"],
            &later["items"][0]["days_late"]
        ),
        (&json!(2), &json!(67)),
        "Dec 20 to Feb 25"
    );
    paid(&much_later, &s.shop.seller, (&maria, &s.natal), 6000).await;
    let after = expect(
        &late_list(&much_later, &s.shop.seller).await,
        StatusCode::OK,
    );
    assert_eq!(
        (
            &after["items"][0]["oldest_due_on"],
            &after["items"][0]["late_cents"]
        ),
        (&json!("2027-01-20"), &json!(4000)),
        "the first one paid; the second partly"
    );
    paid(&much_later, &s.shop.seller, (&maria, &s.natal), 4000).await;
    let cleared = expect(
        &late_list(&much_later, &s.shop.seller).await,
        StatusCode::OK,
    );
    assert_eq!(cleared["items"], json!([]));
}

/// The refund is what was received: the pix part plus this sale's share of
/// a payment that also settled another sale (which keeps its share).
#[sqlx::test(migrations = "../../migrations")]
async fn cancelling_refunds_what_was_received_and_voids_the_rest(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let (first, second) = (shop.natal_codes[0].as_str(), shop.natal_codes[1].as_str());
    let cancelled = sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[first]),
        &maria,
        (10000, 2, "2027-01-10"),
    )
    .await;
    let kept = sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[second]),
        &maria,
        (15990, 1, "2027-01-20"),
    )
    .await;
    let receipt = paid(&app, &s.shop.seller, (&maria, &s.natal), 8000).await;
    assert_eq!(
        allocation_rows(&receipt),
        [(1, 5000), (1, 3000)],
        "Jan 10, then Jan 20"
    );

    let id = id_of(&cancelled);
    let short = cancel(&app, &s.shop.manager, &id, json!([pay("pix", 5990)])).await;
    assert_eq!(
        short.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        short.body
    );
    assert!(
        short.body.contains("10990 cents were received"),
        "{}",
        short.body
    );
    let refunds = json!([pay("pix", 5990), pay("cash", 5000)]);
    let done = expect(
        &cancel(&app, &s.shop.manager, &id, refunds).await,
        StatusCode::OK,
    );
    assert_eq!(
        installment_rows(&done["fiado"]["installments"]),
        [
            row(1, "2027-01-10", 5000, 5000, "voided"),
            row(2, "2027-02-10", 5000, 0, "voided"),
        ]
    );
    assert_eq!(done["fiado"]["open_cents"], 0);

    let mine = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    assert_eq!(mine["balance_cents"], 12990, "only the kept sale is owed");
    let payments = mine["payments"].as_array().unwrap();
    assert_eq!(
        allocation_rows(&payments[0]),
        [(1, 5000), (1, 3000)],
        "as it was"
    );
    let kept_sale = expect(
        &show_sale(&app, &s.shop.seller, &id_of(&kept)).await,
        StatusCode::OK,
    );
    assert_eq!(kept_sale["fiado"]["paid_cents"], 3000);
}

/// A Natal seller sees, settles and lists only Natal's installments;
/// Janduís' stay the owner's. Reads need a sales permission.
#[sqlx::test(migrations = "../../migrations")]
async fn accounts_stay_in_the_callers_stores(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let later = app_at(pool, utc(2027, Month::March, 1, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let jandu =
        support::inventory::receive(&app, &s.shop.operator, &s.jandu, &shop.variant, 1).await;
    sell_on_fiado(
        &app,
        &s.shop.owner,
        (&s.jandu, &[&jandu[0]]),
        &maria,
        (15990, 1, "2027-01-05"),
    )
    .await;
    let natal = shop.natal_codes[0].as_str();
    sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[natal]),
        &maria,
        (10000, 1, "2027-01-10"),
    )
    .await;

    let seller = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    assert_eq!(seller["balance_cents"], 10000);
    assert_eq!(seller["installments"].as_array().unwrap().len(), 1);
    let owner = expect(&account(&app, &s.shop.owner, &maria).await, StatusCode::OK);
    assert_eq!(owner["balance_cents"], 25990);
    let seller_late = expect(&late_list(&later, &s.shop.seller).await, StatusCode::OK);
    assert_eq!(seller_late["items"][0]["late_cents"], 10000);
    let owner_late = expect(&late_list(&later, &s.shop.owner).await, StatusCode::OK);
    assert_eq!(owner_late["items"][0]["late_cents"], 25990);

    let over = pay_customer(
        &app,
        &s.shop.seller,
        &maria,
        payment_body(&s.natal, "pix", 10001),
    )
    .await;
    assert!(
        over.body.contains("more than the 10000 cents"),
        "{}",
        over.body
    );
    let elsewhere = pay_customer(
        &app,
        &s.shop.seller,
        &maria,
        payment_body(&s.jandu, "pix", 100),
    )
    .await;
    assert_eq!(
        elsewhere.status,
        StatusCode::NOT_FOUND,
        "{}",
        elsewhere.body
    );
    let unknown = pay_customer(
        &app,
        &s.shop.seller,
        &s.natal,
        payment_body(&s.natal, "pix", 100),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND, "{}", unknown.body);
    let fiado_back = pay_customer(
        &app,
        &s.shop.seller,
        &maria,
        payment_body(&s.natal, "fiado", 100),
    )
    .await;
    assert_eq!(
        fiado_back.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        fiado_back.body
    );

    let operator = &shop.x.jandu_op;
    for reply in [
        account(&app, operator, &maria).await,
        late_list(&app, operator).await,
        pay_customer(&app, operator, &maria, payment_body(&s.jandu, "pix", 100)).await,
    ] {
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);
    }
    let other = support::catalog::owner_only(&app, "other").await;
    assert_eq!(
        account(&app, &other, &maria).await.status,
        StatusCode::NOT_FOUND
    );
}

/// The late list pages by (oldest unpaid due date, customer id); a cursor
/// the server didn't hand out is a 422.
#[sqlx::test(migrations = "../../migrations")]
async fn the_late_list_pages_by_oldest_due_date(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
    let later = app_at(pool, utc(2027, Month::January, 30, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let maria = customer_id(&app, &s.shop.seller, "Maria").await;
    let ana = customer_id(&app, &s.shop.seller, "Ana").await;
    let (first, second) = (shop.natal_codes[0].as_str(), shop.natal_codes[1].as_str());
    let terms = |due| (15990, 1, due);
    sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[first]),
        &ana,
        terms("2026-12-25"),
    )
    .await;
    sell_on_fiado(
        &app,
        &s.shop.seller,
        (&s.natal, &[second]),
        &maria,
        terms("2026-12-20"),
    )
    .await;

    let page = expect(&late_list(&later, &s.shop.seller).await, StatusCode::OK);
    let ids: Vec<&Value> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| &i["customer"]["id"])
        .collect();
    assert_eq!(ids, [&json!(maria), &json!(ana)], "Dec 20 before Dec 25");
    assert_eq!(page["next_cursor"], Value::Null);
    let dec_20 = time::Date::from_calendar_date(2026, Month::December, 20).unwrap();
    let maria_id = uuid::Uuid::parse_str(&maria).unwrap();
    let after_maria = platform::cursor::encode(&(dec_20, maria_id));
    let path = format!("/receivables/late?cursor={after_maria}");
    let rest = expect(&get(&later, &path, &s.shop.seller).await, StatusCode::OK);
    assert_eq!(rest["items"].as_array().unwrap().len(), 1);
    assert_eq!(rest["items"][0]["customer"]["id"], json!(ana));
    let garbage = get(
        &later,
        "/receivables/late?cursor=not-a-cursor",
        &s.shop.seller,
    )
    .await;
    assert_eq!(
        garbage.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        garbage.body
    );
}
