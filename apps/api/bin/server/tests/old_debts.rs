//! Old debts over HTTP: recording what a customer owed on a paper card,
//! what their next payments settle of it, voiding a typing mistake, who may
//! do each, and every refusal a screen can meet.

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

use support::catalog::{act, expect, id_of, owner_only, post};
use support::fiado::{account, allocation_rows, paid, pay_customer, payment_body, sell_on_fiado};
use support::inventory::{app_at, set_members, utc};
use support::old_debts::{card, owed, post_old_debt, recorded, void_old_debt};
use support::sales::{Shop, customer_id, sales_shop};
use support::team::{join, my_id};

/// December 10, 2026 at noon in Fortaleza: a shop with one unit in Natal
/// and a customer, Maria.
async fn shop_with_maria(pool: PgPool) -> (Router, Shop, String) {
    let app = app_at(pool, utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let maria = customer_id(&app, &shop.x.s.shop.seller, "Maria").await;
    (app, shop, maria)
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_card_is_recorded_once_and_read_in_the_account(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let manager = &s.shop.manager;
    let body = card(&s.natal);
    let debt = recorded(&app, manager, &maria, body.clone()).await;
    assert_eq!(
        debt,
        json!({
            "id": debt["id"],
            "customer_id": maria,
            "store": { "id": s.natal, "name": "Natal" },
            "opening_cents": 1000,
            "amount_cents": 5000,
            "paid_cents": 0,
            "open_cents": 5000,
            "as_of": "2026-12-05",
            "due_on": null,
            "state": "open",
            "days_late": 0,
            "note": "Cartão azul",
            "recorded_at": "2026-12-10T15:00:00Z",
            "recorded_by": { "id": my_id(&app, manager).await, "display_name": "Member" },
            "voided": null,
            "lines": [
                { "kind": "purchase", "amount_cents": 6500, "happened_on": "2026-03-10",
                  "description": "Kaiak 100 ml" },
                { "kind": "payment", "amount_cents": 2500, "happened_on": null,
                  "description": null },
            ],
        })
    );
    let again = post_old_debt(&app, manager, &maria, body).await;
    assert_eq!(expect(&again, StatusCode::OK), debt, "the same key replays");
    let mine = expect(&account(&app, &s.shop.seller, &maria).await, StatusCode::OK);
    assert_eq!(mine["old_debts"], json!([debt]), "the seller reads it");
    assert_eq!(
        (&mine["balance_cents"], &mine["late_cents"]),
        (&json!(5000), &json!(0))
    );
}

/// 50,00 on the card and 100,00 of installments, the first due before the
/// card's day even: 70,00 settles the card and 20,00 of the installment.
#[sqlx::test(migrations = "../../migrations")]
async fn a_payment_settles_the_old_debt_before_any_installment(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let seller = &s.shop.seller;
    let code = shop.natal_codes[0].as_str();
    let terms = (10000, 2, "2026-12-10");
    sell_on_fiado(&app, seller, (&s.natal, &[code]), &maria, terms).await;
    let debt = recorded(&app, &s.shop.owner, &maria, card(&s.natal)).await;
    let over = payment_body(&s.natal, "pix", 15001);
    let over = pay_customer(&app, seller, &maria, over).await;
    assert_eq!(
        expect(&over, StatusCode::UNPROCESSABLE_ENTITY)["detail"],
        "a payment of 15001 cents is more than the 15000 cents the customer owes"
    );
    let receipt = paid(&app, seller, (&maria, &s.natal), 7000).await;
    assert_eq!(
        receipt["old_debt_allocations"],
        json!([{ "old_debt_id": debt["id"], "as_of": "2026-12-05", "amount_cents": 5000 }])
    );
    assert_eq!(allocation_rows(&receipt), [(1, 2000)]);
    let mine = expect(&account(&app, seller, &maria).await, StatusCode::OK);
    assert_eq!(mine["balance_cents"], 8000);
    let shown = &mine["old_debts"][0];
    assert_eq!(
        json!([shown["paid_cents"], shown["open_cents"], shown["state"]]),
        json!([5000, 0, "paid"])
    );
    assert_eq!(
        mine["payments"][0]["old_debt_allocations"],
        receipt["old_debt_allocations"]
    );
    let early = json!({ "received_on": "2026-12-04" });
    let mut body = payment_body(&s.natal, "pix", 100);
    body.as_object_mut()
        .unwrap()
        .extend(early.as_object().unwrap().clone());
    let early = pay_customer(&app, seller, &maria, body).await;
    assert_eq!(
        expect(&early, StatusCode::UNPROCESSABLE_ENTITY)["detail"],
        "a payment of 100 cents on 2026-12-04 is more than the 0 cents owed of sales made until \
         then"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_typing_mistake_is_voided_while_nothing_was_paid(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let manager = &s.shop.manager;
    let body = card(&s.natal);
    let wrong = id_of(&recorded(&app, manager, &maria, body.clone()).await);
    let voided = void_old_debt(&app, manager, (&maria, &wrong), Some("Valor errado")).await;
    let voided = expect(&voided, StatusCode::OK);
    assert_eq!(
        voided["voided"],
        json!({ "voided_at": "2026-12-10T15:00:00Z", "reason": "Valor errado",
                "voided_by": { "id": my_id(&app, manager).await, "display_name": "Member" } })
    );
    assert_eq!(
        json!([
            voided["state"],
            voided["amount_cents"],
            voided["open_cents"]
        ]),
        json!(["voided", 5000, 0])
    );
    let twice = void_old_debt(&app, manager, (&maria, &wrong), None).await;
    assert_eq!(
        expect(&twice, StatusCode::CONFLICT)["detail"],
        format!("old debt {wrong} is already voided")
    );
    let replayed = post_old_debt(&app, manager, &maria, body).await;
    assert_eq!(expect(&replayed, StatusCode::OK), voided, "as it is now");

    let right = id_of(&recorded(&app, manager, &maria, owed(&s.natal, 4000, None)).await);
    let mine = expect(&account(&app, manager, &maria).await, StatusCode::OK);
    let ids: Vec<&Value> = mine["old_debts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|debt| &debt["id"])
        .collect();
    assert_eq!(ids, [&json!(wrong), &json!(right)]);
    assert_eq!(mine["balance_cents"], 4000, "the void one owes nothing");
    paid(&app, manager, (&maria, &s.natal), 1500).await;
    let settled = void_old_debt(&app, manager, (&maria, &right), None).await;
    assert_eq!(
        expect(&settled, StatusCode::CONFLICT)["detail"],
        format!("old debt {right} can't be voided: payments already settled 1500 cents of it")
    );
    let ana = customer_id(&app, manager, "Ana").await;
    let unknown = Uuid::now_v7().to_string();
    for (customer, debt) in [(&ana, &right), (&maria, &unknown)] {
        let missing = void_old_debt(&app, manager, (customer, debt), None).await;
        assert_eq!(
            expect(&missing, StatusCode::NOT_FOUND)["detail"],
            format!("old debt {debt} not found")
        );
    }
}

/// `card` with some fields changed.
fn changed(store: &str, fields: Value) -> Value {
    let mut body = card(store);
    let fields = fields.as_object().unwrap().clone();
    body.as_object_mut().unwrap().extend(fields);
    body
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_bad_card_is_refused_naming_what_is_wrong(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let cases = [
        (
            json!({ "amount_cents": 4999 }),
            "the balance is 4999 cents but the card adds up to 5000 cents (1000 before the first \
             line + 6500 bought - 2500 paid)",
        ),
        (
            json!({ "amount_cents": 0 }),
            "amount_cents must be > 0, got 0",
        ),
        (
            json!({ "opening_cents": -1 }),
            "opening_cents must be >= 0, got -1",
        ),
        (
            json!({ "as_of": "2026-12-11" }),
            "as_of is 2026-12-11; it must be between 2000-01-01 and 2026-12-10 (today)",
        ),
        (
            json!({ "as_of": "2026-01-10" }),
            "lines[0].happened_on is 2026-03-10; it must be between 2000-01-01 and 2026-01-10 \
             (as_of)",
        ),
        (
            json!({ "due_on": "2031-12-11" }),
            "due_on is 2031-12-11; it must be between 2000-01-01 and 2031-12-10 (5 years from \
             today)",
        ),
        (
            json!({ "due_on": "" }),
            "due_on \"\" is not a date in YYYY-MM-DD form",
        ),
        (
            json!({ "lines": [{ "kind": "sale", "amount_cents": 1 }] }),
            "lines[0].kind \"sale\" is unknown, expected purchase or payment",
        ),
    ];
    for (fields, says) in cases {
        let body = changed(&s.natal, fields);
        let refused = post_old_debt(&app, &s.shop.manager, &maria, body).await;
        let problem = expect(&refused, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(problem["detail"], says);
    }
    let long = changed(&s.natal, json!({ "note": "á".repeat(501) }));
    let long = post_old_debt(&app, &s.shop.manager, &maria, long).await;
    assert_eq!(long.status, StatusCode::UNPROCESSABLE_ENTITY);
    let mine = expect(
        &account(&app, &s.shop.manager, &maria).await,
        StatusCode::OK,
    );
    assert_eq!(mine["old_debts"], json!([]), "nothing was written");
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_second_card_a_reused_key_or_an_archived_customer_conflict(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let (owner, manager) = (&s.shop.owner, &s.shop.manager);
    let ana = customer_id(&app, manager, "Ana").await;
    let first = card(&s.natal);
    let marias = id_of(&recorded(&app, manager, &maria, first.clone()).await);
    let second = post_old_debt(&app, manager, &maria, card(&s.natal)).await;
    assert_eq!(
        expect(&second, StatusCode::CONFLICT)["detail"],
        format!(
            "customer {maria} already has an old debt in this store; void it to record another"
        )
    );
    let in_jandu = card(&s.jandu);
    recorded(&app, owner, &maria, in_jandu.clone()).await;
    let mut hidden = card(&s.natal);
    hidden["idempotency_key"] = in_jandu["idempotency_key"].clone();
    let naming_it = format!(", which made old debt {marias}");
    for (body, naming, why) in [
        (first, naming_it.as_str(), "another customer's"),
        (hidden, "", "one in a store the manager can't see"),
    ] {
        let reused = post_old_debt(&app, manager, &ana, body.clone()).await;
        assert_eq!(
            expect(&reused, StatusCode::CONFLICT)["detail"],
            format!(
                "idempotency key {} was already used by another request{naming}",
                body["idempotency_key"].as_str().unwrap()
            ),
            "{why}"
        );
    }
    let archive = format!("/customers/{ana}/archive");
    expect(&act(&app, manager, &archive).await, StatusCode::OK);
    let archived = post_old_debt(&app, manager, &ana, card(&s.natal)).await;
    assert_eq!(
        expect(&archived, StatusCode::CONFLICT)["detail"],
        format!("customer {ana} is archived; unarchive them to record what they owe")
    );
}

/// Recording and voiding take `sales.cancel`; a seller only reads.
#[sqlx::test(migrations = "../../migrations")]
async fn only_who_may_cancel_sales_creates_or_forgives_debts(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let owner = &s.shop.owner;
    let role = json!({ "name": "Cancela", "permissions": ["sales.cancel"] });
    let role = expect(
        &post(&app, owner, "/roles", role).await,
        StatusCode::CREATED,
    );
    let (id, canceller) = join(&app, owner, "cancela@acme.test", &[&id_of(&role)]).await;
    let members = [
        id.as_str(),
        &s.seller_id,
        &my_id(&app, &s.shop.manager).await,
    ];
    set_members(&app, owner, &s.natal, &members).await;
    for allowed in [owner, &s.shop.manager, &canceller] {
        let debt = id_of(&recorded(&app, allowed, &maria, card(&s.natal)).await);
        for refused in [&s.shop.seller, &s.shop.operator] {
            for reply in [
                post_old_debt(&app, refused, &maria, card(&s.natal)).await,
                void_old_debt(&app, refused, (&maria, &debt), None).await,
            ] {
                assert_eq!(
                    expect(&reply, StatusCode::FORBIDDEN)["detail"],
                    "missing permission sales.cancel"
                );
            }
        }
        for (reader, status) in [
            (allowed, StatusCode::OK),
            (&s.shop.seller, StatusCode::OK),
            (&s.shop.operator, StatusCode::FORBIDDEN),
        ] {
            expect(&account(&app, reader, &maria).await, status);
        }
        let gone = void_old_debt(&app, allowed, (&maria, &debt), None).await;
        expect(&gone, StatusCode::OK);
    }
}

/// A store the caller can't access, another company: 404, nothing seen.
#[sqlx::test(migrations = "../../migrations")]
async fn an_old_debt_stays_in_its_store_and_company(pool: PgPool) {
    let (app, shop, maria) = shop_with_maria(pool).await;
    let s = &shop.x.s;
    let manager = &s.shop.manager;
    let elsewhere = post_old_debt(&app, manager, &maria, card(&s.jandu)).await;
    assert_eq!(
        expect(&elsewhere, StatusCode::NOT_FOUND)["detail"],
        format!("store {} not found", s.jandu)
    );
    let jandu = recorded(&app, &s.shop.owner, &maria, card(&s.jandu)).await;
    let jandu = id_of(&jandu);
    let mine = expect(&account(&app, manager, &maria).await, StatusCode::OK);
    assert_eq!(
        json!([mine["old_debts"], mine["balance_cents"]]),
        json!([[], 0])
    );
    let hidden = void_old_debt(&app, manager, (&maria, &jandu), None).await;
    expect(&hidden, StatusCode::NOT_FOUND);
    let other = owner_only(&app, "other").await;
    let theirs = post_old_debt(&app, &other, &maria, card(&s.natal)).await;
    assert_eq!(
        expect(&theirs, StatusCode::NOT_FOUND)["detail"],
        format!("customer {maria} not found")
    );
    let hidden = void_old_debt(&app, &other, (&maria, &jandu), None).await;
    expect(&hidden, StatusCode::NOT_FOUND);

    // Paid by the owner in Natal: the manager sees the payment, not that it
    // went to a debt of Janduís.
    let receipt = paid(&app, &s.shop.owner, (&maria, &s.natal), 5000).await;
    assert_eq!(
        receipt["old_debt_allocations"][0]["old_debt_id"],
        json!(jandu)
    );
    let mine = expect(&account(&app, manager, &maria).await, StatusCode::OK);
    assert_eq!(mine["payments"][0]["old_debt_allocations"], json!([]));
}
