//! `GET /reports/month` on one small shop, its numbers worked out by hand:
//! what counts in which month (the day a sale was made, a payment received,
//! a sale cancelled), what is received against what is sold, and the period
//! each month is compared with.
//!
//! Every unit sells for 159,90 and cost 49,90.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::{Month, OffsetDateTime};

mod support;

use support::catalog::{expect, id_of};
use support::charges::{approved_charge, pay_with};
use support::fiado::{fiado, pay_customer, payment_body};
use support::inventory::{app_at, utc};
use support::links::{act_on, confirm, link_shop};
use support::reports::{cancelled_at, column, report};
use support::sales::{
    Shop, cancel, customer_id, pay, pay_credit, post_sale, sale_body, sales_shop,
};
use support::team::get;

const PRICE: i64 = 15990;
const COST: i64 = 4990;

/// Noon in Fortaleza.
fn noon(month: Month, day: u8) -> OffsetDateTime {
    utc(2027, month, day, (15, 0, 0))
}

struct Seen {
    app: Router,
    shop: Shop,
    /// Every sale, cancelled or not.
    sales: Vec<String>,
}

impl Seen {
    fn manager(&self) -> &str {
        &self.shop.x.s.shop.manager
    }

    async fn month(&self, query: &str) -> Value {
        report(
            &self.app,
            self.manager(),
            &format!("/reports/month?{query}"),
        )
        .await
    }
}

async fn sale(app: &Router, shop: &Shop, units: &[usize], fields: Value) -> String {
    let codes: Vec<&str> = units
        .iter()
        .map(|n| shop.natal_codes[*n].as_str())
        .collect();
    let mut body = sale_body(&shop.x.s.natal, &codes, json!([]));
    let extra = fields.as_object().unwrap().clone();
    body.as_object_mut().unwrap().extend(extra);
    let reply = post_sale(app, &shop.x.s.shop.manager, body).await;
    id_of(&expect(&reply, StatusCode::CREATED))
}

/// February and the first ten days of March 2027, as seen on March 10:
/// - Feb 5: 1 unit, 159,90 by pix;
/// - Feb 10: 1 unit, 159,90 by credit card; cancelled on March 1 at 00:30,
///   159,90 given back by pix;
/// - Feb 28, typed in on March 1: 2 units, 19,80 off = 300,00, of which
///   100,00 by debit card and 200,00 in cash;
/// - March 2: 1 unit, 50,00 in cash and 109,90 on fiado, of which 40,00 paid
///   by credit card on March 5 (typed in on March 8);
/// - March 10, today: 1 unit, 159,90 in cash.
async fn shop_on_march_10(pool: &PgPool) -> Seen {
    let at = |month, day| app_at(pool.clone(), noon(month, day));
    let shop = sales_shop(&support::app(pool.clone()), "acme", 6).await;
    let manager = shop.x.s.shop.manager.clone();
    let pix = json!({ "payments": [pay("pix", PRICE)] });
    let feb_5 = sale(&at(Month::February, 5), &shop, &[0], pix).await;
    let credit = json!({ "payments": [pay_credit(PRICE, 3)] });
    let feb_10 = sale(&at(Month::February, 10), &shop, &[1], credit).await;
    let march_1 = at(Month::March, 1);
    let refund = json!([pay("pix", PRICE)]);
    expect(
        &cancel(&march_1, &manager, &feb_10, refund).await,
        StatusCode::OK,
    );
    cancelled_at(pool, &feb_10, "2027-03-01T03:30:00Z").await;
    let late = json!({ "sold_on": "2027-02-28", "discount": { "cents": 1980 },
                       "payments": [pay("debit_card", 10000), pay("cash", 20000)] });
    let feb_28 = sale(&march_1, &shop, &[2, 3], late).await;
    let customer = customer_id(&march_1, &manager, "Bia").await;
    let on_fiado = json!({ "customer_id": customer,
        "payments": [pay("cash", 5000), fiado(PRICE - 5000, 1, "2027-04-02")] });
    let march_2 = sale(&at(Month::March, 2), &shop, &[4], on_fiado).await;
    let mut paid = payment_body(&shop.x.s.natal, "credit_card", 4000);
    paid["card_installments"] = json!(1);
    paid["received_on"] = json!("2027-03-05");
    let march_8 = at(Month::March, 8);
    expect(
        &pay_customer(&march_8, &manager, &customer, paid).await,
        StatusCode::CREATED,
    );
    let app = at(Month::March, 10);
    let cash = json!({ "payments": [pay("cash", PRICE)] });
    let march_10 = sale(&app, &shop, &[5], cash).await;
    Seen {
        app,
        shop,
        sales: vec![feb_5, feb_10, feb_28, march_2, march_10],
    }
}

/// (from, to, sold, sales, cancelled, profit).
fn sold(figures: &Value) -> Value {
    json!([
        figures["period"]["from"],
        figures["period"]["to"],
        figures["sold_cents"],
        figures["sale_count"],
        figures["cancelled_count"],
        figures["profit_cents"],
    ])
}

/// [total, from sales, from fiado, refunded] of the money received.
fn parts(received: &Value) -> Value {
    json!([
        received["total_cents"],
        received["from_sales_cents"],
        received["from_fiado_cents"],
        received["refunded_cents"],
    ])
}

fn by_method(received: &Value) -> Vec<(String, Value)> {
    let methods = received["by_method"].as_array().unwrap();
    methods
        .iter()
        .map(|m| (m["method"].as_str().unwrap().to_owned(), parts(m)))
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_current_month_runs_until_today_against_as_many_days(pool: PgPool) {
    let seen = shop_on_march_10(&pool).await;
    let march = seen.month("").await;
    assert_eq!(
        (&march["month"], &march["finished"]),
        (&json!("2027-03"), &json!(false))
    );
    assert_eq!(
        sold(&march["current"]),
        json!([
            "2027-03-01",
            "2027-03-10",
            2 * PRICE,
            2,
            0,
            2 * (PRICE - COST)
        ])
    );
    // Feb 28's sale is out: it was made after February 10.
    assert_eq!(
        sold(&march["previous"]),
        json!(["2027-02-01", "2027-02-10", PRICE, 1, 1, PRICE - COST])
    );
    assert_eq!(march["first_sale_on"], "2027-02-05");
    assert_eq!(
        march["today"],
        json!({ "on": "2027-03-10", "sold_cents": PRICE, "sale_count": 1 })
    );
}

/// March: 50,00 + 159,90 in cash with sales, 40,00 of fiado by credit card,
/// 159,90 given back by pix. The 109,90 on fiado is no money yet.
#[sqlx::test(migrations = "../../migrations")]
async fn received_is_what_came_in_less_what_went_back(pool: PgPool) {
    let seen = shop_on_march_10(&pool).await;
    let march = seen.month("month=2027-03").await;
    let received = &march["current"]["received"];
    assert_eq!(parts(received), json!([9000, 20990, 4000, 15990]));
    assert_eq!(received["by_card_cents"], 4000);
    assert_eq!(
        by_method(received),
        [
            ("cash".to_owned(), json!([20990, 20990, 0, 0])),
            ("pix".to_owned(), json!([-15990, 0, 0, 15990])),
            ("debit_card".to_owned(), json!([0, 0, 0, 0])),
            ("credit_card".to_owned(), json!([4000, 0, 4000, 0])),
        ]
    );
    // The sale cancelled in March had been paid in February: it stays there.
    let before = &march["previous"]["received"];
    assert_eq!(parts(before), json!([31980, 31980, 0, 0]));
    assert_eq!(before["by_card_cents"], PRICE);
}

/// Paid on February 27, typed in on March 1: money of February.
#[sqlx::test(migrations = "../../migrations")]
async fn a_fiado_payment_is_of_the_day_it_was_received(pool: PgPool) {
    let shop = sales_shop(&support::app(pool.clone()), "acme", 1).await;
    let (manager, natal) = (&shop.x.s.shop.manager, &shop.x.s.natal);
    let february_20 = app_at(pool.clone(), noon(Month::February, 20));
    let customer = customer_id(&february_20, manager, "Bia").await;
    let on_fiado = json!({ "customer_id": customer,
                           "payments": [fiado(PRICE, 1, "2027-03-20")] });
    sale(&february_20, &shop, &[0], on_fiado).await;
    let march_1 = app_at(pool, noon(Month::March, 1));
    let mut paid = payment_body(natal, "pix", 4000);
    paid["received_on"] = json!("2027-02-27");
    expect(
        &pay_customer(&march_1, manager, &customer, paid).await,
        StatusCode::CREATED,
    );
    for (month, received) in [("2027-02", 4000), ("2027-03", 0)] {
        let path = format!("/reports/month?month={month}");
        let seen = report(&march_1, manager, &path).await;
        let of = &seen["current"]["received"];
        assert_eq!(parts(of), json!([received, 0, received, 0]), "{month}");
    }
}

/// Money charged by InfinitePay counts once, as the payment of the sale it
/// paid; an approved charge or a paid link without a sale isn't in the report.
#[sqlx::test(migrations = "../../migrations")]
async fn a_charge_or_a_link_counts_once_and_only_in_a_sale(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let (app, manager, natal) = (
        x.app(time::Duration::ZERO),
        &x.shop.x.s.shop.manager,
        x.natal(),
    );
    let received = async || {
        let month = report(&app, manager, "/reports/month?month=2026-03").await;
        let received = &month["current"]["received"];
        json!([received["total_cents"], received["by_card_cents"]])
    };
    let charge = approved_charge(&app, manager, natal, PRICE).await;
    assert_eq!(received().await, json!([0, 0]), "no sale yet");
    let paid = json!([pay_with(&charge, PRICE)]);
    let body = sale_body(natal, &[x.code(0)], paid);
    expect(&post_sale(&app, manager, body).await, StatusCode::CREATED);
    assert_eq!(received().await, json!([PRICE, PRICE]));

    let waiting = id_of(&x.link(&[1]).await);
    assert_eq!(
        received().await,
        json!([PRICE, PRICE]),
        "a link is no money"
    );
    let sold = confirm(&app, manager, &waiting, "pix").await;
    expect(&sold, StatusCode::OK);
    assert_eq!(received().await, json!([2 * PRICE, PRICE]));

    // Given up, then its unit sold over the counter, then paid after all:
    // paid without a sale.
    let late = id_of(&x.link(&[2]).await);
    expect(
        &act_on(&app, manager, &late, "give-up").await,
        StatusCode::OK,
    );
    let body = sale_body(natal, &[x.code(2)], json!([pay("cash", PRICE)]));
    expect(&post_sale(&app, manager, body).await, StatusCode::CREATED);
    let unsold = expect(
        &confirm(&app, manager, &late, "credit_card").await,
        StatusCode::OK,
    );
    assert_eq!(unsold["sale_id"], Value::Null);
    assert_eq!(received().await, json!([3 * PRICE, PRICE]));
}

/// February whole: the sale typed in on March 1 is of February 28, and the
/// cancelled one counts only as cancelled and as money received.
#[sqlx::test(migrations = "../../migrations")]
async fn a_finished_month_is_whole_and_so_is_the_one_before(pool: PgPool) {
    let seen = shop_on_march_10(&pool).await;
    let february = seen.month("month=2027-02").await;
    assert_eq!(february["finished"], true);
    let current = &february["current"];
    let total = PRICE + 30000;
    assert_eq!(
        sold(current),
        json!(["2027-02-01", "2027-02-28", total, 2, 1, total - 3 * COST])
    );
    assert_eq!(
        parts(&current["received"]),
        json!([2 * PRICE + 30000, 2 * PRICE + 30000, 0, 0])
    );
    assert_eq!(current["received"]["by_card_cents"], PRICE + 10000);
    assert_eq!(
        sold(&february["previous"]),
        json!(["2027-01-01", "2027-01-31", 0, 0, 0, 0])
    );
    assert_eq!(february["today"]["sold_cents"], PRICE, "today is today");
}

/// Sold and profit are the sums of what each sale shows.
#[sqlx::test(migrations = "../../migrations")]
async fn a_month_is_the_sum_of_its_sales(pool: PgPool) {
    let seen = shop_on_march_10(&pool).await;
    let (mut total, mut profit) = (0, 0);
    for id in &seen.sales {
        let sale = report(&seen.app, seen.manager(), &format!("/sales/{id}")).await;
        if sale["status"] == "completed" {
            total += sale["total_cents"].as_i64().unwrap();
            profit += sale["profit_cents"].as_i64().unwrap();
        }
    }
    let months = [
        seen.month("month=2027-02").await,
        seen.month("month=2027-03").await,
    ];
    let sum = |field: &str| -> i64 {
        let of = |month: &Value| month["current"][field].as_i64().unwrap();
        months.iter().map(of).sum()
    };
    assert_eq!((sum("sold_cents"), sum("profit_cents")), (total, profit));
    let period = "from=2027-02-01&to=2027-03-10";
    for by in ["brand", "product"] {
        let path = format!("/reports/sales-by-{by}?{period}");
        let ranking = report(&seen.app, seen.manager(), &path).await;
        assert_eq!(
            ranking["total"],
            json!({ "units": 5, "net_cents": total, "profit_cents": profit }),
            "{by}"
        );
        assert_eq!(column(&ranking, "/items", "/sold/units"), [5], "{by}");
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_month_that_is_not_one_or_has_not_started_is_refused(pool: PgPool) {
    let app = app_at(pool, noon(Month::March, 10));
    let owner = support::catalog::owner_only(&app, "acme").await;
    for (month, says) in [
        (
            "2027-04",
            "it must be between 2000-01 and 2027-03 (this month)",
        ),
        (
            "1999-12",
            "it must be between 2000-01 and 2027-03 (this month)",
        ),
        ("2027-13", "is not a month in YYYY-MM form"),
        ("march", "is not a month in YYYY-MM form"),
    ] {
        let reply = get(&app, &format!("/reports/month?month={month}"), &owner).await;
        let problem = expect(&reply, StatusCode::UNPROCESSABLE_ENTITY);
        let detail = problem["detail"].as_str().unwrap();
        assert!(detail.contains(says) && detail.contains(month), "{detail}");
    }
}
