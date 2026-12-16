//! Making payment links over HTTP: units priced and reserved like a sale's,
//! InfinitePay (a named fake) asked for the address from the stored link,
//! repeats, who may charge into the account, and the list. When InfinitePay
//! gives no address: payment_link_address.rs.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use kernel::TenantId;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Duration;

mod support;

use support::catalog::{expect, id_of, perfume, variant};
use support::inventory::{entry_body, post_entry, receive, stores};
use support::links::*;
use support::sales::customer_id;
use support::team::get;

const OFF: &str = "payment links are not configured";

#[sqlx::test(migrations = "../../migrations")]
async fn a_link_prices_and_reserves_units_and_gets_its_address(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let (app, s) = (x.app(Duration::ZERO), &x.shop.x.s);
    let kaiak = perfume(&app, &s.shop.owner).await;
    let big = variant(&kaiak, "100 ml");
    let more = receive(
        &app,
        &s.shop.operator,
        &s.natal,
        big["id"].as_str().unwrap(),
        2,
    )
    .await;
    let bia = customer_id(&app, x.seller(), "Bia").await;
    let mut body = link_body(&s.natal, &[&more[0], &format!("SS1:{}", more[1])]);
    body["discount"] = json!({ "percent": 10 });
    body["customer_id"] = json!(bia);
    body["note"] = json!(" Entregar na sexta ");

    let link = expect(
        &post_link(&app, x.seller(), body).await,
        StatusCode::CREATED,
    );

    let mut codes = more.clone();
    codes.sort();
    let line = |code: &String| {
        json!({ "code": code, "unit_price_cents": 15990,
                "variant": { "id": big["id"], "label": "100 ml",
                             "product": { "id": kaiak["id"], "name": "Kaiak Aventura", "brand": null } } })
    };
    let id = id_of(&link);
    assert_eq!(
        link,
        json!({
            "id": id, "store": { "id": s.natal, "name": "Natal" }, "status": "waiting",
            "expired": false, "url": page(1), "url_problem": null,
            "description": "Kaiak Aventura 100 ml e mais 1",
            "created_at": "2026-03-10T15:00:00Z",
            "created_by": { "id": s.seller_id, "display_name": "Member" },
            "expires_at": "2026-03-11T15:00:00Z", "reserved_until": "2026-03-11T15:10:00Z",
            "customer": { "id": bia, "name": "Bia" }, "note": "Entregar na sexta",
            "lines": [line(&codes[0]), line(&codes[1])],
            "subtotal_cents": 31980, "discount_cents": 3198, "total_cents": 28782,
            "decided_at": null, "decided_by": null, "payment": null, "unsold": null,
            "sale_id": null, "refunded_at": null
        })
    );
    let shown = expect(&show_link(&app, x.seller(), &id).await, StatusCode::OK);
    assert_eq!(shown, link);

    // What InfinitePay was asked: the stored total and deadline, nothing of
    // the customer.
    let orders = x.gateway.orders();
    assert_eq!(orders.len(), 1);
    assert_eq!(orders[0].total.cents(), 28782);
    assert_eq!(orders[0].description, "Kaiak Aventura 100 ml e mais 1");
    assert_eq!(orders[0].valid_until, t0() + Duration::hours(24));
    let (stored,): (String,) = sqlx::query_as("SELECT order_ref FROM payment_links")
        .fetch_one(&x.pool)
        .await
        .unwrap();
    assert_eq!(orders[0].order_ref.as_str(), stored);
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_request_again_is_the_same_link(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let app = x.app(Duration::ZERO);
    let body = x.body(&[1, 0]);
    let made = expect(
        &post_link(&app, x.seller(), body.clone()).await,
        StatusCode::CREATED,
    );
    let mut same = body.clone();
    same["unit_codes"] = json!([x.code(0), x.code(1)]);
    same["discount"] = json!({ "cents": 0 });
    for repeat in [body.clone(), same] {
        let again = expect(&post_link(&app, x.seller(), repeat).await, StatusCode::OK);
        assert_eq!(again, made);
    }
    assert_eq!(x.gateway.orders().len(), 1, "its address was there already");

    let key = body["idempotency_key"].as_str().unwrap();
    let says = format!("idempotency key {key} was already used by another request");
    let bia = customer_id(&app, x.seller(), "Bia").await;
    for (field, value) in [
        ("unit_codes", json!([x.code(0)])),
        ("unit_codes", json!([x.code(0), x.code(2)])),
        ("discount", json!({ "cents": 1 })),
        ("customer_id", json!(bia)),
        ("note", json!("outra")),
        ("store_id", json!(x.shop.x.s.jandu)),
    ] {
        let mut other = body.clone();
        other[field] = value;
        let reply = post_link(&app, &x.shop.x.s.shop.owner, other).await;
        assert_eq!(refused(&reply, StatusCode::CONFLICT), says, "{field}");
    }
    // Days later, whatever happened: as it is now, without asking again.
    let late = x.app(Duration::days(3));
    let again = expect(&post_link(&late, x.seller(), body).await, StatusCode::OK);
    assert_eq!(
        (&again["id"], &again["expired"]),
        (&made["id"], &json!(true))
    );
    assert_eq!(again["reserved_until"], Value::Null);
    assert_eq!(x.gateway.orders().len(), 1);
}

/// Off, or the account is another company's: the same 503, nothing written.
/// Links made before keep working: one made yesterday may be paid today.
#[sqlx::test(migrations = "../../migrations")]
async fn only_the_accounts_company_charges_by_link(pool: PgPool) {
    let x = link_shop(pool.clone(), 3).await;
    let on = x.app(Duration::ZERO);
    let globex = stores(&support::app(pool.clone()), "globex").await;
    let available = async |app: &axum::Router, who: &str| {
        expect(
            &get(app, "/payment-links/availability", who).await,
            StatusCode::OK,
        )
    };
    let yes = json!({ "available": true, "automatic": false });
    let no = json!({ "available": false, "automatic": false });
    assert_eq!(available(&on, x.seller()).await, yes);
    assert_eq!(available(&on, &globex.shop.owner).await, no);
    let body = link_body(&globex.natal, &[x.code(0)]);
    let reply = post_link(&on, &globex.shop.owner, body).await;
    assert_eq!(refused(&reply, StatusCode::SERVICE_UNAVAILABLE), OFF);

    let [sold, given_up, waiting] = [
        id_of(&x.link(&[0]).await),
        id_of(&x.link(&[1]).await),
        id_of(&x.link(&[2]).await),
    ];
    let asked = x.gateway.orders().len();
    for off in [
        support::app(pool.clone()),
        x.app_for(TenantId::generate(), Duration::ZERO),
    ] {
        assert_eq!(available(&off, x.seller()).await, no);
        let reply = post_link(&off, x.seller(), x.body(&[0])).await;
        assert_eq!(refused(&reply, StatusCode::SERVICE_UNAVAILABLE), OFF);
        let reply = act_on(&off, x.seller(), &waiting, "url").await;
        assert_eq!(refused(&reply, StatusCode::SERVICE_UNAVAILABLE), OFF);
        expect(&show_link(&off, x.seller(), &waiting).await, StatusCode::OK);
        expect(
            &list_links(&off, x.seller(), x.natal(), "").await,
            StatusCode::OK,
        );
        let reply = confirm(&off, x.seller(), &sold, "pix").await;
        assert_eq!(expect(&reply, StatusCode::OK)["status"], "sold");
        expect(
            &act_on(&off, x.seller(), &given_up, "give-up").await,
            StatusCode::OK,
        );
    }
    assert_eq!(x.gateway.orders().len(), asked);
    let (links,): (i64,) = sqlx::query_as("SELECT count(*) FROM payment_links")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(links, 3);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_link_is_reached_only_from_its_store_by_who_sells(pool: PgPool) {
    let x = link_shop(pool.clone(), 1).await;
    let (app, s) = (x.app(Duration::ZERO), &x.shop.x.s);
    let globex = stores(&support::app(pool), "globex").await;
    let codes = receive(&app, &s.shop.operator, &s.jandu, &x.shop.variant, 1).await;
    let body = link_body(&s.jandu, &[&codes[0]]);
    let there = expect(
        &post_link(&app, &s.shop.owner, body.clone()).await,
        StatusCode::CREATED,
    );
    let there = id_of(&there);
    let says = format!("payment link {there} not found");
    for outsider in [x.seller(), &globex.shop.owner] {
        for reply in [
            show_link(&app, outsider, &there).await,
            confirm(&app, outsider, &there, "pix").await,
            act_on(&app, outsider, &there, "give-up").await,
            act_on(&app, outsider, &there, "sell").await,
            act_on(&app, outsider, &there, "refund").await,
        ] {
            assert_eq!(refused(&reply, StatusCode::NOT_FOUND), says);
        }
        let listed = list_links(&app, outsider, &s.jandu, "").await;
        assert_eq!(expect(&listed, StatusCode::OK)["items"], json!([]));
    }
    let reply = act_on(&app, x.seller(), &there, "url").await;
    assert_eq!(refused(&reply, StatusCode::NOT_FOUND), says);
    let reply = post_link(&app, x.seller(), link_body(&s.jandu, &[&codes[0]])).await;
    let hidden = format!("store {} not found", s.jandu);
    assert_eq!(refused(&reply, StatusCode::NOT_FOUND), hidden);
    let reply = post_link(&app, x.seller(), body).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND, "{}", reply.body);
    let standing = expect(
        &show_link(&app, &s.shop.owner, &there).await,
        StatusCode::OK,
    );
    assert_eq!(standing["status"], "waiting");

    let missing = "missing permission sales.create";
    for reply in [
        get(&app, "/payment-links/availability", &s.shop.operator).await,
        post_link(&app, &s.shop.operator, x.body(&[0])).await,
        list_links(&app, &s.shop.operator, &s.natal, "").await,
        show_link(&app, &s.shop.operator, &there).await,
        act_on(&app, &s.shop.operator, &there, "url").await,
        confirm(&app, &s.shop.operator, &there, "pix").await,
        act_on(&app, &s.shop.operator, &there, "give-up").await,
        act_on(&app, &s.shop.operator, &there, "sell").await,
        act_on(&app, &s.shop.operator, &there, "refund").await,
    ] {
        assert_eq!(refused(&reply, StatusCode::FORBIDDEN), missing);
    }
}

/// Each refusal, word for word: the web maps them. None leaves a link or a
/// call to InfinitePay behind.
#[sqlx::test(migrations = "../../migrations")]
async fn what_cant_be_charged_by_link(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let (app, s) = (x.app(Duration::ZERO), &x.shop.x.s);
    let expiring = entry_body(&s.natal, &x.shop.variant, 1, Some("2026-03-10"));
    let entry = expect(
        &post_entry(&app, &s.shop.operator, expiring).await,
        StatusCode::CREATED,
    );
    let soon = entry["items"][0]["unit_codes"][0].as_str().unwrap();
    let there = receive(&app, &s.shop.operator, &s.jandu, &x.shop.variant, 1).await;
    let with = |field: &str, value: Value| {
        let mut body = x.body(&[0]);
        body[field] = value;
        body
    };
    let unknown = "0199a1b2-0000-7000-8000-000000000001";
    let (unprocessable, conflict) = (StatusCode::UNPROCESSABLE_ENTITY, StatusCode::CONFLICT);
    for (body, status, says) in [
        (
            with("discount", json!({ "cents": PRICE - 99 })),
            unprocessable,
            "a payment link charges at least 100 cents, got a total of 99 cents".to_owned(),
        ),
        (
            with("discount", json!({ "cents": PRICE + 1 })),
            unprocessable,
            "discount of 15991 cents is more than the subtotal of 15990 cents".to_owned(),
        ),
        (
            with("customer_id", json!(unknown)),
            StatusCode::NOT_FOUND,
            format!("customer {unknown} not found"),
        ),
        (
            with("unit_codes", json!([soon])),
            conflict,
            format!("unit {soon} expires on 2026-03-10, before the payment link does"),
        ),
        (
            link_body(&s.natal, &[&there[0]]),
            conflict,
            format!("unit {} can't be sold: in another store", there[0]),
        ),
    ] {
        let reply = post_link(&app, &s.shop.owner, body).await;
        assert_eq!(refused(&reply, status), says);
    }
    for body in [
        with("unit_codes", json!([])),
        with("unit_codes", json!(["7K3"])),
    ] {
        let reply = post_link(&app, x.seller(), body).await;
        assert_eq!(reply.status, unprocessable, "{}", reply.body);
    }
    assert!(x.gateway.orders().is_empty());
    let listed = expect(
        &list_links(&app, x.seller(), x.natal(), "").await,
        StatusCode::OK,
    );
    assert_eq!(listed["items"], json!([]));
    expect(
        &post_link(&app, x.seller(), x.body(&[0])).await,
        StatusCode::CREATED,
    );
}

/// Waiting, expired or not, and paid without a sale; not the settled ones.
#[sqlx::test(migrations = "../../migrations")]
async fn the_list_has_what_still_asks_for_something(pool: PgPool) {
    let x = link_shop(pool, 5).await;
    let app = x.app(Duration::hours(30));
    let [expired, sold, given_up, refunded] = [
        id_of(&x.link(&[0]).await),
        id_of(&x.link(&[1]).await),
        id_of(&x.link(&[2]).await),
        id_of(&x.link(&[3]).await),
    ];
    let waiting = id_of(&x.link_after(&[4], Duration::hours(10)).await);
    let paid = id_of(&x.link_after(&[2], Duration::hours(26)).await);
    let act = async |id: &str, what: &str| {
        expect(&act_on(&app, x.seller(), id, what).await, StatusCode::OK);
    };
    let pay = async |id: &str| {
        expect(&confirm(&app, x.seller(), id, "pix").await, StatusCode::OK);
    };
    pay(&sold).await;
    act(&given_up, "give-up").await;
    for id in [&paid, &refunded] {
        act(id, "give-up").await;
        pay(id).await;
    }
    act(&refunded, "refund").await;

    let listed = expect(
        &list_links(&app, x.seller(), x.natal(), "").await,
        StatusCode::OK,
    );
    let rows: Vec<Value> = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| json!([l["id"], l["status"], l["expired"], l["unsold"]["reason"]]))
        .collect();
    assert_eq!(
        rows,
        [
            json!([paid, "paid", false, "given_up"]),
            json!([waiting, "waiting", false, null]),
            json!([expired, "waiting", true, null]),
        ]
    );
    assert_eq!(
        listed["items"][1],
        json!({ "id": waiting, "store": { "id": x.natal(), "name": "Natal" }, "status": "waiting",
                "expired": false, "url": page(5), "description": "Kaiak", "unit_count": 1,
                "total_cents": PRICE, "customer": null, "created_at": "2026-03-11T01:00:00Z",
                "expires_at": "2026-03-12T01:00:00Z", "unsold": null })
    );

    // Given up, it can still be paid: she finds it apart.
    let apart = expect(
        &list_links(&app, x.seller(), x.natal(), "&given_up=true").await,
        StatusCode::OK,
    );
    let apart = apart["items"].as_array().unwrap();
    assert_eq!(apart.len(), 1);
    assert_eq!(apart[0]["id"], json!(given_up));
    assert_eq!(apart[0]["status"], json!("cancelled"));
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_list_pages_newest_first(pool: PgPool) {
    let x = link_shop(pool, 31).await;
    let app = x.app(Duration::ZERO);
    let mut made = Vec::new();
    for n in 0..31 {
        made.push(id_of(&x.link(&[n]).await));
    }
    made.reverse();
    let ids = |page: &Value| -> Vec<String> {
        let items = page["items"].as_array().unwrap();
        items.iter().map(id_of).collect()
    };
    let first = expect(
        &list_links(&app, x.seller(), x.natal(), "").await,
        StatusCode::OK,
    );
    assert_eq!(ids(&first), made[..30]);
    let next = format!("&cursor={}", first["next_cursor"].as_str().unwrap());
    let second = expect(
        &list_links(&app, x.seller(), x.natal(), &next).await,
        StatusCode::OK,
    );
    assert_eq!(ids(&second), made[30..]);
    assert_eq!(second["next_cursor"], Value::Null);
    for path in [
        "/payment-links".to_owned(),
        format!("/payment-links?store_id={}&cursor=junk", x.natal()),
    ] {
        let reply = get(&app, &path, x.seller()).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{path}: {}",
            reply.body
        );
    }
}
