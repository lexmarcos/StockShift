//! Card charges over HTTP: the seller creates one, InfinitePay's app
//! charges the card, the return brings codes, she says what happened, and
//! an approved charge pays one sale or is marked refunded.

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
use uuid::Uuid;

mod support;

use support::catalog::{expect, id_of};
use support::charges::*;
use support::client::Reply;
use support::inventory::{app_at, stores, utc};
use support::sales::{cancel, pay, pay_credit, post_sale, sale_body, sales_shop, show_sale};
use support::team::get;

const PRICE: i64 = 15990;

fn refused(reply: &Reply, status: StatusCode, says: &str) {
    assert_eq!(reply.status, status, "{}", reply.body);
    let detail = reply.json()["detail"].as_str().unwrap().to_owned();
    assert_eq!(detail, says);
}

#[sqlx::test(migrations = "../../migrations")]
async fn from_the_charge_to_the_sale_it_paid(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 15, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 2).await;
    let (seller, natal) = (&shop.x.s.shop.seller, shop.x.s.natal.as_str());
    let mut body = charge_body(natal, PRICE);
    body["installments"] = json!(3);
    let charge = expect(
        &post_charge(&app, seller, body.clone()).await,
        StatusCode::CREATED,
    );
    let id = id_of(&charge);
    let order_ref = charge["order_ref"].as_str().unwrap().to_owned();
    assert_eq!(
        charge,
        json!({ "id": id, "order_ref": order_ref, "store_id": natal, "method": "credit_card",
                "amount_cents": PRICE, "installments": 3, "status": "open", "codes": null,
                "created_at": "2026-12-15T15:00:00Z", "sale_id": null })
    );
    assert_eq!(order_ref.len(), 22);

    let back = send_return(&app, return_body(&order_ref)).await;
    assert_eq!(
        (back.status, back.body.as_str()),
        (StatusCode::NO_CONTENT, "")
    );
    let shown = expect(&show_charge(&app, seller, &id).await, StatusCode::OK);
    assert_eq!(shown["status"], "open", "a return never means paid");
    assert_eq!(
        shown["codes"],
        json!({ "nsu": NSU, "aut": "QDSLRR", "card_brand": "visa",
                "returned_at": "2026-12-15T15:00:00Z" })
    );
    let approved = expect(&decide(&app, seller, &id, "approve").await, StatusCode::OK);
    assert_eq!(approved["status"], "approved");
    let listed = expect(&unused(&app, seller, natal, "").await, StatusCode::OK);
    assert_eq!(listed["items"], json!([approved]), "charged, no sale yet");

    let sale_json = sale_body(
        natal,
        &[&shop.natal_codes[0]],
        json!([pay_with(&id, PRICE)]),
    );
    let sale = expect(
        &post_sale(&app, seller, sale_json.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(
        sale["payments"],
        json!([{ "method": "credit_card", "amount_cents": PRICE,
                 "charge": { "id": id, "installments": 3, "nsu": NSU, "aut": "QDSLRR",
                             "card_brand": "visa" },
                 "payment_link": null, "card_installments": 3 }])
    );
    let paid = expect(&show_charge(&app, seller, &id).await, StatusCode::OK);
    assert_eq!(paid["sale_id"], sale["id"]);
    let listed = expect(&unused(&app, seller, natal, "").await, StatusCode::OK);
    assert_eq!(listed["items"], json!([]));
    // Both requests again: the same charge and the same sale.
    let same = expect(&post_charge(&app, seller, body).await, StatusCode::OK);
    assert_eq!(same, paid);
    let same = expect(&post_sale(&app, seller, sale_json).await, StatusCode::OK);
    assert_eq!(same["id"], sale["id"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_used_key_asks_for_the_same_charge_or_is_refused(pool: PgPool) {
    let app = support::app(pool);
    let x = stores(&app, "acme").await;
    let body = charge_body(&x.natal, 5000);
    let operator_made = expect(
        &post_charge(&app, &x.shop.owner, body.clone()).await,
        StatusCode::CREATED,
    );
    let key = body["idempotency_key"].as_str().unwrap();
    let says = format!("idempotency key {key} was already used by another request");
    for (field, value) in [
        ("amount_cents", json!(5001)),
        ("installments", json!(2)),
        ("method", json!("debit_card")),
        ("store_id", json!(x.jandu)),
    ] {
        let mut other = body.clone();
        other[field] = value;
        let reply = post_charge(&app, &x.shop.owner, other).await;
        refused(&reply, StatusCode::CONFLICT, &says);
    }
    let same = expect(
        &post_charge(&app, &x.shop.seller, body).await,
        StatusCode::OK,
    );
    assert_eq!(same, operator_made);
    // Taken in a store the seller can't see: a 409, never that charge.
    let hidden = charge_body(&x.jandu, 5000);
    expect(
        &post_charge(&app, &x.shop.owner, hidden.clone()).await,
        StatusCode::CREATED,
    );
    let mut mine = hidden.clone();
    mine["store_id"] = json!(x.natal);
    let key = hidden["idempotency_key"].as_str().unwrap();
    let says = format!("idempotency key {key} was already used by another request");
    let reply = post_charge(&app, &x.shop.seller, mine).await;
    refused(&reply, StatusCode::CONFLICT, &says);
}

#[sqlx::test(migrations = "../../migrations")]
async fn what_infinitepay_wont_charge_is_a_422(pool: PgPool) {
    let app = support::app(pool);
    let x = stores(&app, "acme").await;
    for (method, cents, count, says) in [
        (
            "pix",
            5000,
            1,
            "method \"pix\" can't be charged, expected debit_card or credit_card",
        ),
        (
            "debit_card",
            5000,
            2,
            "installments must be 1..1 for debit_card, got 2",
        ),
        (
            "credit_card",
            5000,
            13,
            "installments must be 1..12 for credit_card, got 13",
        ),
        (
            "credit_card",
            99,
            1,
            "amount_cents must be >= 100 (at least 100 per installment, 1 asked), got 99",
        ),
        (
            "credit_card",
            299,
            3,
            "amount_cents must be >= 300 (at least 100 per installment, 3 asked), got 299",
        ),
    ] {
        let mut body = charge_body(&x.natal, cents);
        body["method"] = json!(method);
        body["installments"] = json!(count);
        let reply = post_charge(&app, &x.shop.seller, body).await;
        refused(&reply, StatusCode::UNPROCESSABLE_ENTITY, says);
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_seller_decides_and_repeating_changes_nothing(pool: PgPool) {
    let app = support::app(pool);
    let x = stores(&app, "acme").await;
    let seller = &x.shop.seller;
    let id = id_of(&new_charge(&app, seller, &x.natal, 5000).await);
    let says = |verb: &str, why: &str| format!("card charge {id} can't be {verb}: {why}");
    let to = async |decision: &str| decide(&app, seller, &id, decision).await;

    let early = says("refunded", "it was never approved");
    refused(&to("refund").await, StatusCode::CONFLICT, &early);
    // Declined by mistake, then approved; approved by mistake, then declined.
    for (decision, status) in [
        ("decline", "declined"),
        ("decline", "declined"),
        ("approve", "approved"),
        ("approve", "approved"),
        ("decline", "declined"),
        ("approve", "approved"),
    ] {
        let now = expect(&to(decision).await, StatusCode::OK);
        assert_eq!(now["status"], status);
    }
    for _ in 0..2 {
        assert_eq!(
            expect(&to("refund").await, StatusCode::OK)["status"],
            "refunded"
        );
    }
    for (decision, verb) in [("approve", "approved"), ("decline", "declined")] {
        let over = says(verb, "it was already refunded");
        refused(&to(decision).await, StatusCode::CONFLICT, &over);
    }
    let listed = expect(&unused(&app, seller, &x.natal, "").await, StatusCode::OK);
    assert_eq!(listed["items"], json!([]), "given back: nothing to find");
}

/// Other companies' and other stores' charges don't exist; a role without
/// sales.create doesn't charge.
#[sqlx::test(migrations = "../../migrations")]
async fn a_charge_is_reached_only_from_its_store(pool: PgPool) {
    let app = support::app(pool);
    let acme = stores(&app, "acme").await;
    let globex = stores(&app, "globex").await;
    let there = approved_charge(&app, &acme.shop.owner, &acme.jandu, 5000).await;
    for outsider in [&acme.shop.seller, &globex.shop.owner] {
        for reply in [
            show_charge(&app, outsider, &there).await,
            decide(&app, outsider, &there, "approve").await,
            decide(&app, outsider, &there, "refund").await,
        ] {
            let says = format!("card charge {there} not found");
            refused(&reply, StatusCode::NOT_FOUND, &says);
        }
        let listed = expect(
            &unused(&app, outsider, &acme.jandu, "").await,
            StatusCode::OK,
        );
        assert_eq!(listed["items"], json!([]));
        let reply = post_charge(&app, outsider, charge_body(&acme.jandu, 5000)).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{}", reply.body);
    }
    let reply = post_charge(&app, &acme.shop.operator, charge_body(&acme.natal, 5000)).await;
    refused(
        &reply,
        StatusCode::FORBIDDEN,
        "missing permission sales.create",
    );
}

/// Money no sale accounts for: approved, or never answered (the app closed
/// first), with the codes of a return or without. Declined, refunded and
/// used charges are settled.
#[sqlx::test(migrations = "../../migrations")]
async fn the_unused_list_has_every_charge_that_may_hold_money(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let (s, natal) = (&shop.x.s, shop.x.s.natal.as_str());
    let (owner, seller) = (&s.shop.owner, &s.shop.seller);
    let silent = new_charge(&app, seller, natal, PRICE).await;
    let returned = new_charge(&app, seller, natal, PRICE).await;
    let body = return_body(returned["order_ref"].as_str().unwrap());
    assert_eq!(send_return(&app, body).await.status, StatusCode::NO_CONTENT);
    let approved = approved_charge(&app, seller, natal, PRICE).await;
    let declined = approved_charge(&app, seller, natal, PRICE).await;
    decide(&app, seller, &declined, "decline").await;
    let refunded = approved_charge(&app, seller, natal, PRICE).await;
    decide(&app, seller, &refunded, "refund").await;
    let used = approved_charge(&app, seller, natal, PRICE).await;
    let rows = json!([pay_with(&used, PRICE)]);
    let sold = sell_with(&app, seller, natal, &shop.natal_codes[0], rows).await;
    expect(&sold, StatusCode::CREATED);
    let there = id_of(&new_charge(&app, owner, &s.jandu, PRICE).await);

    let listed = expect(&unused(&app, seller, natal, "").await, StatusCode::OK);
    let rows: Vec<Value> = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| json!([c["id"], c["status"], c["codes"]["aut"]]))
        .collect();
    let expected = [
        json!([approved, "approved", null]),
        json!([returned["id"], "open", "QDSLRR"]),
        json!([silent["id"], "open", null]),
    ];
    assert_eq!(rows, expected);
    let hidden = expect(&unused(&app, seller, &s.jandu, "").await, StatusCode::OK);
    assert_eq!(hidden["items"], json!([]), "a store she can't access");
    let owners = expect(&unused(&app, owner, &s.jandu, "").await, StatusCode::OK);
    assert_eq!(owners["items"][0]["id"], json!(there));
    assert_eq!(owners["items"].as_array().unwrap().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_unused_list_pages_newest_first(pool: PgPool) {
    let app = support::app(pool);
    let x = stores(&app, "acme").await;
    let owner = &x.shop.owner;
    let mut made = Vec::new();
    for n in 0..31 {
        // Open and approved ones share one order.
        made.push(match n % 2 {
            0 => approved_charge(&app, owner, &x.natal, 5000).await,
            _ => id_of(&new_charge(&app, owner, &x.natal, 5000).await),
        });
    }
    approved_charge(&app, owner, &x.jandu, 5000).await; // another store
    made.reverse();
    let ids = |page: &Value| -> Vec<String> {
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(id_of)
            .collect()
    };
    let first = expect(&unused(&app, owner, &x.natal, "").await, StatusCode::OK);
    assert_eq!(ids(&first), made[..30]);
    let next = format!("&cursor={}", first["next_cursor"].as_str().unwrap());
    let second = expect(&unused(&app, owner, &x.natal, &next).await, StatusCode::OK);
    assert_eq!(ids(&second), made[30..]);
    assert_eq!(second["next_cursor"], Value::Null);

    for query in ["&unused=false", "", "&unused=true&cursor=junk"] {
        let path = format!("/card-charges?store_id={}{query}", x.natal);
        let reply = get(&app, &path, owner).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{query}: {}",
            reply.body
        );
    }
}

async fn sell_with(app: &Router, cookie: &str, store: &str, code: &str, rows: Value) -> Reply {
    post_sale(app, cookie, sale_body(store, &[code], rows)).await
}

/// Each reason a charge can't pay a sale, word for word: the web matches
/// them. Nothing is sold by a refused sale.
#[sqlx::test(migrations = "../../migrations")]
async fn a_charge_that_cant_pay_the_sale_is_named_with_why(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 2).await;
    let (s, natal) = (&shop.x.s, shop.x.s.natal.as_str());
    let (owner, seller, code) = (&s.shop.owner, &s.shop.seller, &shop.natal_codes[0]);
    let open = id_of(&new_charge(&app, seller, natal, PRICE).await);
    let declined = id_of(&new_charge(&app, seller, natal, PRICE).await);
    decide(&app, seller, &declined, "decline").await;
    let refunded = approved_charge(&app, seller, natal, PRICE).await;
    decide(&app, seller, &refunded, "refund").await;
    let there = approved_charge(&app, owner, &s.jandu, PRICE).await;
    let used = approved_charge(&app, seller, natal, PRICE).await;
    let rows = json!([pay_with(&used, PRICE)]);
    let sold = sell_with(&app, seller, natal, &shop.natal_codes[1], rows).await;
    let sale = id_of(&expect(&sold, StatusCode::CREATED));
    let paid = format!("it already paid sale {sale}");
    for (who, charge, why) in [
        (seller, &open, "it wasn't approved yet"),
        (seller, &declined, "it was declined"),
        (seller, &refunded, "it was refunded"),
        (seller, &used, paid.as_str()),
        (owner, &there, "it was made in another store"),
    ] {
        let rows = json!([pay_with(charge, PRICE)]);
        let reply = sell_with(&app, who, natal, code, rows).await;
        let says = format!("card charge {charge} can't pay this sale: {why}");
        refused(&reply, StatusCode::CONFLICT, &says);
    }
    for unknown in [there.clone(), Uuid::now_v7().to_string()] {
        let rows = json!([pay_with(&unknown, PRICE)]);
        let reply = sell_with(&app, seller, natal, code, rows).await;
        let says = format!("card charge {unknown} not found");
        refused(&reply, StatusCode::NOT_FOUND, &says);
    }

    let good = approved_charge(&app, seller, natal, PRICE).await;
    let small = json!([pay_with(&good, PRICE - 1), pay("cash", 1)]);
    let mut debit = pay_with(&good, PRICE);
    debit["method"] = json!("debit_card");
    let mut pix = pay_with(&good, PRICE);
    pix["method"] = json!("pix");
    let twice = json!([pay_with(&good, PRICE), pay_with(&good, PRICE)]);
    for (rows, says) in [
        (
            small,
            format!(
                "payments[0] is credit_card of 15989 cents, but card charge {good} was \
                 credit_card of 15990 cents"
            ),
        ),
        (
            json!([debit]),
            format!(
                "payments[0] is debit_card of 15990 cents, but card charge {good} was \
                 credit_card of 15990 cents"
            ),
        ),
        (
            json!([pix]),
            "payments[0].charge_id only goes with a debit_card or credit_card payment".to_owned(),
        ),
        (
            twice,
            format!("payments[1].charge_id {good} is already on another row"),
        ),
    ] {
        let reply = sell_with(&app, seller, natal, code, rows).await;
        refused(&reply, StatusCode::UNPROCESSABLE_ENTITY, &says);
    }
    // The unit and the charge are both still there, next to other methods
    // and a card charged on another machine.
    let mut body = sale_body(natal, &[code], json!([pay_with(&good, PRICE)]));
    body["discount"] = Value::Null;
    expect(&post_sale(&app, seller, body).await, StatusCode::CREATED);
}

/// The charge stays on the cancelled sale: it neither pays another nor is
/// declined or marked refunded; the refund is the sale's.
#[sqlx::test(migrations = "../../migrations")]
async fn a_cancelled_sale_keeps_its_charge(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let (s, natal) = (&shop.x.s, shop.x.s.natal.as_str());
    let (seller, code) = (&s.shop.seller, &shop.natal_codes[0]);
    let charge = approved_charge(&app, seller, natal, 10000).await;
    let rows = json!([pay_with(&charge, 10000), pay_credit(5990, 1)]);
    let sold = sell_with(&app, seller, natal, code, rows).await;
    let sale = id_of(&expect(&sold, StatusCode::CREATED));

    let mut with_charge = pay("credit_card", PRICE);
    with_charge["charge_id"] = json!(charge);
    let reply = cancel(&app, &s.shop.manager, &sale, json!([with_charge])).await;
    refused(
        &reply,
        StatusCode::UNPROCESSABLE_ENTITY,
        "refunds[0].charge_id only goes with a debit_card or credit_card payment",
    );
    let back = json!([pay("credit_card", PRICE)]);
    let cancelled = expect(
        &cancel(&app, &s.shop.manager, &sale, back.clone()).await,
        StatusCode::OK,
    );
    assert_eq!(cancelled["cancellation"]["refunds"], back);
    let shown = expect(&show_sale(&app, seller, &sale).await, StatusCode::OK);
    assert_eq!(shown["payments"][0]["charge"]["id"], json!(charge));
    assert_eq!(
        shown["payments"][0]["charge"]["nsu"],
        Value::Null,
        "no return yet"
    );
    assert_eq!(shown["payments"][1]["charge"], Value::Null);

    for (decision, verb) in [("refund", "refunded"), ("decline", "declined")] {
        let reply = decide(&app, seller, &charge, decision).await;
        let says = format!("card charge {charge} can't be {verb}: it paid sale {sale}");
        refused(&reply, StatusCode::CONFLICT, &says);
    }
    let rows = json!([pay_with(&charge, 10000), pay("cash", 5990)]);
    let again = sell_with(&app, seller, natal, code, rows).await;
    let says = format!("card charge {charge} can't pay this sale: it already paid sale {sale}");
    refused(&again, StatusCode::CONFLICT, &says);
    let listed = expect(&unused(&app, seller, natal, "").await, StatusCode::OK);
    assert_eq!(listed["items"], json!([]));
}
