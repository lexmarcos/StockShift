//! What becomes of a payment link over HTTP: confirmed (a sale, or paid
//! with why not), given up, sold later, refunded; and what its reservation
//! stops meanwhile, explained in the same words by every screen.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Duration;

mod support;

use support::catalog::{expect, id_of, patch, post};
use support::inventory::{write_off, write_off_body};
use support::links::*;
use support::moves::{close, codes_in, count, scan, send_transfer, transfer, transfer_body};
use support::sales::{
    cancel, customer_id, pay, post_sale, sale_body, scan_for_sale, sell, show_sale, unit_state,
};
use support::team::get;

const HOUR: Duration = Duration::HOUR;
/// When a reservation made at `t0` ends.
const FREE: Duration = Duration::minutes(24 * 60 + 10);

#[sqlx::test(migrations = "../../migrations")]
async fn a_confirmed_link_is_a_sale_like_any_other(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let (app, s) = (x.app(HOUR * 2), &x.shop.x.s);
    let bia = customer_id(&app, x.seller(), "Bia").await;
    let mut body = x.body(&[0, 1]);
    body["discount"] = json!({ "cents": 980 });
    body["customer_id"] = json!(bia);
    body["note"] = json!("Entregar");
    let made = post_link(&x.app(Duration::ZERO), x.seller(), body).await;
    let id = id_of(&expect(&made, StatusCode::CREATED));
    // Its price stands, whatever the store charges now.
    let dearer = json!({ "sale_price_cents": 99999 });
    let path = format!("/catalog/variants/{}", x.shop.variant);
    expect(
        &patch(&app, &s.shop.owner, &path, dearer).await,
        StatusCode::OK,
    );

    let sold = expect(
        &confirm(&app, x.seller(), &id, "credit_card").await,
        StatusCode::OK,
    );

    let sale_id = sold["sale_id"].as_str().unwrap().to_owned();
    assert_eq!(sold["status"], "sold");
    assert_eq!(sold["reserved_until"], Value::Null);
    assert_eq!(sold["decided_at"], "2026-03-10T17:00:00Z");
    assert_eq!(
        sold["decided_by"],
        json!({ "id": s.seller_id, "display_name": "Member" })
    );
    assert_eq!(
        sold["payment"],
        json!({ "method": "credit_card", "confirmed_by": "seller", "paid_cents": null,
                "installments": null, "receipt_url": null })
    );
    let sale = expect(
        &show_sale(&app, &s.shop.manager, &sale_id).await,
        StatusCode::OK,
    );
    assert_eq!(
        (
            &sale["sold_at"],
            &sale["note"],
            &sale["customer"]["id"],
            &sale["seller"]["id"]
        ),
        (
            &json!("2026-03-10T17:00:00Z"),
            &json!("Entregar"),
            &json!(bia),
            &json!(s.seller_id)
        )
    );
    let money = [
        "subtotal_cents",
        "discount_cents",
        "total_cents",
        "cost_cents",
        "profit_cents",
    ];
    let money = money.map(|field| sale[field].as_i64().unwrap());
    assert_eq!(money, [31980, 980, 31000, 9980, 21020]);
    assert_eq!(sale["lines"][1]["unit_price_cents"], PRICE);
    assert_eq!(
        sale["payments"],
        json!([{ "method": "credit_card", "amount_cents": 31000, "charge": null,
                 "payment_link": { "id": id }, "card_installments": null }]),
        "the seller said credit, not in how many"
    );
    for n in [0, 1] {
        let state = unit_state(&app, x.seller(), x.code(n)).await;
        assert_eq!(state, ("sold".to_owned(), "sold".to_owned()));
    }
    let unit = get(&app, &format!("/stock/units/{}", x.code(0)), x.seller()).await;
    let history = expect(&unit, StatusCode::OK)["history"].clone();
    assert_eq!(
        history[1]["reference"],
        json!({ "kind": "sale", "id": sale_id })
    );

    // Again, by whatever method: nothing changes, one sale.
    let again = confirm(&x.app(HOUR * 5), x.seller(), &id, "pix").await;
    assert_eq!(expect(&again, StatusCode::OK), sold);
    expect(&act_on(&app, x.seller(), &id, "sell").await, StatusCode::OK);
    let counter = sale_body(x.natal(), &[x.code(2)], json!([pay("pix", 99999)]));
    let counter = expect(
        &post_sale(&app, x.seller(), counter).await,
        StatusCode::CREATED,
    );
    assert_eq!(counter["payments"][0]["payment_link"], Value::Null);
    let listed = expect(&get(&app, "/sales", x.seller()).await, StatusCode::OK);
    let links: Vec<Value> = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|sale| json!([sale["id"], sale["payment_link"]]))
        .collect();
    assert_eq!(links.len(), 2, "one sale per link");
    assert!(links.contains(&json!([sale_id, { "id": id }])), "{links:?}");
    assert!(links.contains(&json!([counter["id"], null])), "{links:?}");

    // Cancelled like any sale; the link stays with it.
    let back = json!([pay("credit_card", 31000)]);
    let cancelled = cancel(&app, &s.shop.manager, &sale_id, back).await;
    let cancelled = expect(&cancelled, StatusCode::OK);
    assert_eq!(
        cancelled["payments"][0]["payment_link"],
        json!({ "id": id })
    );
    let reply = act_on(&app, x.seller(), &id, "refund").await;
    let says = format!("payment link {id} can't be refunded: it already made a sale");
    assert_eq!(refused(&reply, StatusCode::CONFLICT), says);
    expect(
        &post_link(&app, x.seller(), x.body(&[0])).await,
        StatusCode::CREATED,
    );
}

/// Late, with the units still there: sold, dated by the deadline. Resold
/// meanwhile: paid, and she refunds it or sells it once she can.
#[sqlx::test(migrations = "../../migrations")]
async fn a_late_confirmation_sells_what_is_still_there(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let [free, resold] = [id_of(&x.link(&[0]).await), id_of(&x.link(&[1, 2]).await)];
    let late = x.app(Duration::days(4));
    let waiting = expect(&show_link(&late, x.seller(), &free).await, StatusCode::OK);
    assert_eq!(
        (&waiting["status"], &waiting["expired"]),
        (&json!("waiting"), &json!(true))
    );
    let sold = expect(
        &confirm(&late, x.seller(), &free, "pix").await,
        StatusCode::OK,
    );
    assert_eq!(
        (&sold["status"], &sold["expired"]),
        (&json!("sold"), &json!(false))
    );
    assert_eq!(sold["decided_at"], "2026-03-14T15:00:00Z");
    let sale = show_sale(&late, x.seller(), sold["sale_id"].as_str().unwrap()).await;
    assert_eq!(
        expect(&sale, StatusCode::OK)["sold_at"],
        "2026-03-11T15:00:00Z"
    );

    let other = id_of(&sell(&late, x.seller(), x.natal(), &[x.code(2)]).await);
    let paid = expect(
        &confirm(&late, x.seller(), &resold, "pix").await,
        StatusCode::OK,
    );
    let detail = format!("unit {} can't be sold: already sold", x.code(2));
    assert_eq!(paid["status"], "paid");
    assert_eq!(
        paid["unsold"],
        json!({ "reason": "unit_unavailable", "detail": detail })
    );
    assert_eq!(
        (&paid["sale_id"], &paid["payment"]["method"]),
        (&Value::Null, &json!("pix"))
    );
    assert_eq!(unit_state(&late, x.seller(), x.code(1)).await.0, "in_stock");
    let still = expect(
        &act_on(&late, x.seller(), &resold, "sell").await,
        StatusCode::OK,
    );
    assert_eq!(still, paid);
    let reply = act_on(&late, x.seller(), &resold, "give-up").await;
    let says =
        format!("payment link {resold} can't be cancelled: it was already confirmed as paid");
    assert_eq!(refused(&reply, StatusCode::CONFLICT), says);
    // The other sale cancelled: now she can.
    let back = json!([pay("pix", PRICE)]);
    let cancelled = cancel(&late, &x.shop.x.s.shop.manager, &other, back).await;
    expect(&cancelled, StatusCode::OK);
    let sold = expect(
        &act_on(&late, x.seller(), &resold, "sell").await,
        StatusCode::OK,
    );
    assert_eq!(
        (&sold["status"], &sold["unsold"]),
        (&json!("sold"), &Value::Null)
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_given_up_link_frees_its_units_and_may_still_be_paid(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let app = x.app(HOUR);
    let id = id_of(&x.link(&[0]).await);
    let says = |verb: &str, why: &str| format!("payment link {id} can't be {verb}: {why}");
    for (what, verb) in [("sell", "sold"), ("refund", "refunded")] {
        let reply = act_on(&app, x.seller(), &id, what).await;
        let never = says(verb, "it was never confirmed as paid");
        assert_eq!(refused(&reply, StatusCode::CONFLICT), never);
    }
    let reply = confirm(&app, x.seller(), &id, "cash").await;
    assert_eq!(
        refused(&reply, StatusCode::UNPROCESSABLE_ENTITY),
        "method \"cash\" can't pay a payment link, expected pix or credit_card"
    );
    for app in [&app, &x.app(HOUR * 2)] {
        let given_up = expect(
            &act_on(app, x.seller(), &id, "give-up").await,
            StatusCode::OK,
        );
        assert_eq!(given_up["status"], "cancelled");
        assert_eq!(
            given_up["decided_at"], "2026-03-10T16:00:00Z",
            "only the first counts"
        );
        assert_eq!(given_up["reserved_until"], Value::Null);
    }
    sell(&app, x.seller(), x.natal(), &[x.code(0)]).await;
    let paid = expect(&confirm(&app, x.seller(), &id, "pix").await, StatusCode::OK);
    assert_eq!(
        (&paid["status"], &paid["unsold"]),
        (
            &json!("paid"),
            &json!({ "reason": "given_up",
                     "detail": "it was given up before its payment was confirmed" })
        )
    );
    for app in [&app, &x.app(HOUR * 3)] {
        let back = expect(
            &act_on(app, x.seller(), &id, "refund").await,
            StatusCode::OK,
        );
        assert_eq!(back["status"], "refunded");
        assert_eq!(back["refunded_at"], "2026-03-10T16:00:00Z");
        assert_eq!(back["unsold"]["reason"], "given_up");
    }
    let over = "it was already refunded";
    let reply = confirm(&app, x.seller(), &id, "pix").await;
    assert_eq!(refused(&reply, StatusCode::CONFLICT), says("paid", over));
    for (what, verb) in [("give-up", "cancelled"), ("sell", "sold")] {
        let reply = act_on(&app, x.seller(), &id, what).await;
        assert_eq!(refused(&reply, StatusCode::CONFLICT), says(verb, over));
    }
}

/// The scan says it; the sale, the write-off, the transfer and a second link
/// refuse it naming the unit; all in the same words, until the margin ends.
#[sqlx::test(migrations = "../../migrations")]
async fn a_reserved_unit_is_explained_wherever_it_is_refused(pool: PgPool) {
    let x = link_shop(pool, 5).await;
    let s = &x.shop.x.s;
    x.link(&[0, 1, 2, 3]).await;
    let why = "reserved by a payment link until 2026-03-11T15:10:00Z";
    let last = x.app(FREE - Duration::SECOND);
    for n in 0..4 {
        let scanned = scan_for_sale(&last, x.seller(), x.natal(), x.code(n)).await;
        let scanned = expect(&scanned, StatusCode::OK);
        assert_eq!(
            (&scanned["sellable"], &scanned["refusal"]),
            (&json!(false), &json!(why))
        );
    }
    // Each document takes one free unit too: it goes nowhere either.
    let taking = |n: usize| [x.code(4), x.code(n)];
    let both = json!([pay("pix", 2 * PRICE)]);
    let sale = sale_body(x.natal(), &taking(0), both);
    let off = write_off_body(x.natal(), &taking(1), "damaged");
    let send = transfer_body(x.natal(), &s.jandu, &taking(2));
    let link = link_body(x.natal(), &taking(3));
    for (reply, n, verb) in [
        (post_sale(&last, x.seller(), sale.clone()).await, 0, "sold"),
        (
            write_off(&last, &s.shop.operator, off.clone()).await,
            1,
            "written off",
        ),
        (
            send_transfer(&last, &s.shop.operator, send.clone()).await,
            2,
            "transferred",
        ),
        (post_link(&last, x.seller(), link.clone()).await, 3, "sold"),
    ] {
        let says = format!("unit {} can't be {verb}: {why}", x.code(n));
        assert_eq!(refused(&reply, StatusCode::CONFLICT), says);
    }
    assert_eq!(unit_state(&last, x.seller(), x.code(4)).await.0, "in_stock");

    let free = x.app(FREE);
    let scanned = scan_for_sale(&free, x.seller(), x.natal(), x.code(0)).await;
    assert_eq!(expect(&scanned, StatusCode::OK)["sellable"], true);
    let alone = |mut body: Value, n: usize| {
        body["unit_codes"] = json!([x.code(n)]);
        body
    };
    let mut sale = alone(sale, 0);
    sale["payments"] = json!([pay("pix", PRICE)]);
    expect(
        &post_sale(&free, x.seller(), sale).await,
        StatusCode::CREATED,
    );
    expect(
        &write_off(&free, &s.shop.operator, alone(off, 1)).await,
        StatusCode::CREATED,
    );
    expect(
        &send_transfer(&free, &s.shop.operator, alone(send, 2)).await,
        StatusCode::CREATED,
    );
    expect(
        &post_link(&free, x.seller(), alone(link, 3)).await,
        StatusCode::CREATED,
    );
}

/// A paid link's reason is what the scan says of the same unit then.
#[sqlx::test(migrations = "../../migrations")]
async fn a_paid_link_and_the_scan_give_the_same_reason(pool: PgPool) {
    let x = link_shop(pool, 5).await;
    let (late, s) = (x.app(FREE), &x.shop.x.s);
    let mut links = Vec::new();
    for n in 0..4 {
        links.push(id_of(&x.link(&[n]).await));
    }
    sell(&late, x.seller(), x.natal(), &[x.code(0)]).await;
    let off = write_off_body(x.natal(), &[x.code(1)], "damaged");
    expect(
        &write_off(&late, &s.shop.operator, off).await,
        StatusCode::CREATED,
    );
    transfer(&late, &s.shop.operator, (x.natal(), &s.jandu), &[x.code(2)]).await;
    x.link_after(&[3], FREE).await;
    for (n, id) in links.iter().enumerate() {
        let paid = expect(&confirm(&late, x.seller(), id, "pix").await, StatusCode::OK);
        let scanned = scan_for_sale(&late, x.seller(), x.natal(), x.code(n)).await;
        let why = expect(&scanned, StatusCode::OK)["refusal"]
            .as_str()
            .unwrap()
            .to_owned();
        let says = format!("unit {} can't be sold: {why}", x.code(n));
        assert_eq!(
            paid["unsold"],
            json!({ "reason": "unit_unavailable", "detail": says })
        );
    }
}

/// A count expects a reserved unit; closing neither writes it off nor
/// brings it over.
#[sqlx::test(migrations = "../../migrations")]
async fn a_count_expects_a_reserved_unit_and_leaves_it(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let (app, s) = (x.app(HOUR), &x.shop.x.s);
    let id = id_of(&x.link(&[0, 1]).await);
    let there = count(&app, &s.shop.operator, &s.jandu).await;
    expect(
        &scan(&app, &s.shop.operator, &there, &[x.code(1)]).await,
        StatusCode::OK,
    );
    expect(
        &close(&app, &s.shop.operator, &there, "keep", true).await,
        StatusCode::OK,
    );

    let here = count(&app, &s.shop.operator, x.natal()).await;
    let shown = get(&app, &format!("/stock/counts/{here}"), &s.shop.operator).await;
    assert_eq!(expect(&shown, StatusCode::OK)["expected_count"], 3);
    let closed = close(&app, &s.shop.operator, &here, "write_off", false).await;
    let closed = expect(&closed, StatusCode::OK);
    assert_eq!(codes_in(&closed["missing"]).len(), 3);
    let state = async |n: usize| unit_state(&app, &s.shop.operator, x.code(n)).await.0;
    assert_eq!(
        [state(0).await, state(1).await, state(2).await],
        ["in_stock", "in_stock", "written_off"]
    );
    let sold = expect(&confirm(&app, x.seller(), &id, "pix").await, StatusCode::OK);
    assert_eq!(sold["status"], "sold");
}

#[sqlx::test(migrations = "../../migrations")]
async fn an_archived_customer_is_why_and_not_an_error(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(Duration::ZERO);
    let bia = customer_id(&app, x.seller(), "Bia").await;
    let mut body = x.body(&[0]);
    body["customer_id"] = json!(bia);
    let id = id_of(&expect(
        &post_link(&app, x.seller(), body).await,
        StatusCode::CREATED,
    ));
    let path = format!("/customers/{bia}/archive");
    expect(
        &post(&app, x.seller(), &path, json!({})).await,
        StatusCode::OK,
    );
    let why = format!("customer {bia} is archived; unarchive them to sell to them");

    let paid = expect(&confirm(&app, x.seller(), &id, "pix").await, StatusCode::OK);
    assert_eq!(
        paid["unsold"],
        json!({ "reason": "customer_archived", "detail": why })
    );
    assert_eq!(unit_state(&app, x.seller(), x.code(0)).await.0, "in_stock");
    let mut body = x.body(&[1]);
    body["customer_id"] = json!(bia);
    let reply = post_link(&app, x.seller(), body).await;
    assert_eq!(refused(&reply, StatusCode::CONFLICT), why);
}
