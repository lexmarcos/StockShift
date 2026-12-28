//! A customer payment's and an old debt's idempotency key answer only the
//! request that made them. The same request again (tomorrow, after another
//! payment, after the customer was renamed or archived) is that record; any
//! other one is a 409 naming it, never a receipt of money nobody recorded.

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

use support::catalog::{act, expect, id_of, post};
use support::client::Reply;
use support::fiado::{account, paid, pay_customer, payment_body, sell_on_fiado};
use support::inventory::{app_at, utc};
use support::old_debts::{card, post_old_debt, recorded, void_old_debt};
use support::replays::{
    Change, assert_every_property, at_the_insert, changed, detail, taken, taken_unseen,
};
use support::sales::{Shop, customer_id, patch_customer, sales_shop};

struct Setup {
    app: Router,
    next_day: Router,
    shop: Shop,
    maria: String,
    ana: String,
}

impl Setup {
    /// Maria owes 319,80 in Natal, in 2 installments.
    async fn new(pool: PgPool) -> Self {
        let app = app_at(pool.clone(), utc(2026, Month::December, 25, (15, 0, 0)));
        let next_day = app_at(pool, utc(2026, Month::December, 26, (15, 0, 0)));
        let shop = sales_shop(&app, "acme", 2).await;
        let seller = &shop.x.s.shop.seller;
        let maria = customer_id(&app, seller, "Maria").await;
        let ana = customer_id(&app, seller, "Ana").await;
        let codes = [shop.natal_codes[0].as_str(), shop.natal_codes[1].as_str()];
        let sold = (shop.x.s.natal.as_str(), codes.as_slice());
        sell_on_fiado(&app, seller, sold, &maria, (31980, 2, "2027-01-10")).await;
        Self {
            app,
            next_day,
            shop,
            maria,
            ana,
        }
    }

    fn natal(&self) -> &str {
        &self.shop.x.s.natal
    }

    fn owner(&self) -> &str {
        &self.shop.x.s.shop.owner
    }

    fn seller(&self) -> &str {
        &self.shop.x.s.shop.seller
    }

    fn manager(&self) -> &str {
        &self.shop.x.s.shop.manager
    }

    async fn marias(&self, field: &str) -> Value {
        let mine = account(&self.app, self.owner(), &self.maria).await;
        expect(&mine, StatusCode::OK)[field].clone()
    }

    /// Renames and archives Maria.
    async fn marias_record_changes(&self) {
        let (app, id) = (&self.app, &self.maria);
        let name = json!({ "name": "Maria Clara" });
        let renamed = patch_customer(app, self.owner(), id, name).await;
        expect(&renamed, StatusCode::OK);
        let archive = format!("/customers/{id}/archive");
        expect(&act(app, self.owner(), &archive).await, StatusCode::OK);
    }
}

/// `body` posted to `path` by the owner, to run beside another.
fn sending(
    setup: &Setup,
    (path, body): (String, Value),
) -> impl Future<Output = Reply> + Send + 'static {
    let (app, cookie) = (setup.app.clone(), setup.owner().to_owned());
    async move { post(&app, &cookie, &path, body).await }
}

fn payments_of(customer: &str) -> String {
    format!("/customers/{customer}/payments")
}

fn old_debts_of(customer: &str) -> String {
    format!("/customers/{customer}/old-debts")
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_payment_again_is_the_same_receipt(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, seller, maria) = (&setup.app, setup.seller(), setup.maria.as_str());
    let mut body = payment_body(setup.natal(), "credit_card", 5000);
    body["card_installments"] = json!(2);
    let made = pay_customer(app, seller, maria, body.clone()).await;
    let made = expect(&made, StatusCode::CREATED);
    paid(app, seller, (maria, setup.natal()), 5000).await;
    setup.marias_record_changes().await;

    let mut pinned = changed(&body, "/received_on", json!("2026-12-25"));
    pinned["note"] = json!(" Pagou na feira ");
    for (app, repeat) in [
        (app, &body),
        (app, &pinned),
        (&setup.next_day, &body),
        (&setup.next_day, &pinned),
    ] {
        let again = pay_customer(app, seller, maria, repeat.clone()).await;
        assert_eq!(expect(&again, StatusCode::OK), made);
    }
    assert_eq!(setup.marias("balance_cents").await, 21980);
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_payment_with_the_key_is_refused_naming_the_first(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, seller, maria) = (&setup.app, setup.seller(), setup.maria.as_str());
    let mut body = payment_body(setup.natal(), "credit_card", 5000);
    body["card_installments"] = json!(2);
    let made = pay_customer(app, seller, maria, body.clone()).await;
    let made = expect(&made, StatusCode::CREATED);
    let on = |at: &str, value: Value| changed(&body, at, value);
    let payment = "CustomerPaymentRequest";
    let mut debit = on("/method", json!("debit_card"));
    debit.as_object_mut().unwrap().remove("card_installments");
    let changes: Vec<Change> = vec![
        (
            payment,
            "store_id",
            on("/store_id", json!(setup.shop.x.s.jandu)),
        ),
        (payment, "method", debit),
        (payment, "amount_cents", on("/amount_cents", json!(5001))),
        (
            payment,
            "card_installments",
            on("/card_installments", json!(3)),
        ),
        (payment, "note", on("/note", Value::Null)),
        (payment, "note", on("/note", json!("Outra"))),
        (
            payment,
            "received_on",
            on("/received_on", json!("2026-12-24")),
        ),
    ];
    let says = taken(&body, "payment", &id_of(&made));
    // Another customer's payment, word for word: not theirs.
    let mut tried = vec![(setup.ana.as_str(), "customer", body.clone())];
    tried.extend(
        changes
            .iter()
            .map(|(_, field, b)| (maria, *field, b.clone())),
    );
    for (customer, field, other) in tried {
        let reply = pay_customer(app, setup.owner(), customer, other).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{field} {}", reply.body);
        assert_eq!(detail(&reply), says, "{field}");
    }
    assert_every_property(&[payment], &changes);

    assert_eq!(setup.marias("balance_cents").await, 26980);
    // She pays the same amount again the same day: a payment of its own.
    let second = on("/idempotency_key", json!(Uuid::now_v7()));
    let second = pay_customer(app, seller, maria, second).await;
    expect(&second, StatusCode::CREATED);
    assert_eq!(setup.marias("balance_cents").await, 21980);
}

/// A credit card payment from before 0032 never said its installments, and
/// a repeat has to: refused naming it, never taken for the same (like the
/// sale's rows).
#[sqlx::test(migrations = "../../migrations")]
async fn a_payment_whose_installments_nobody_recorded_is_not_assumed_the_same(pool: PgPool) {
    let setup = Setup::new(pool.clone()).await;
    let mut body = payment_body(setup.natal(), "credit_card", 5000);
    body["card_installments"] = json!(1);
    let made = pay_customer(&setup.app, setup.seller(), &setup.maria, body.clone()).await;
    let made = expect(&made, StatusCode::CREATED);
    for sql in [
        "ALTER TABLE customer_payments DROP CONSTRAINT customer_payments_card_installments_known",
        "UPDATE customer_payments SET card_installments = NULL",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let reply = pay_customer(&setup.app, setup.seller(), &setup.maria, body.clone()).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(detail(&reply), taken(&body, "payment", &id_of(&made)));
}

/// Two requests with one key at once: one payment, the other told so.
#[sqlx::test(migrations = "../../migrations")]
async fn two_payments_racing_for_one_key_make_one(pool: PgPool) {
    let setup = Setup::new(pool.clone()).await;
    let first = payment_body(setup.natal(), "pix", 3000);
    let second = changed(&first, "/amount_cents", json!(4000));
    let requests =
        [first.clone(), second].map(|body| sending(&setup, (payments_of(&setup.maria), body)));
    let replies = at_the_insert(&pool, "customer_payments", requests).await;
    one_made(&replies, |made| taken(&first, "payment", &id_of(made)));
    let payments = setup.marias("payments").await;
    assert_eq!(payments.as_array().unwrap().len(), 1);
}

/// One reply is a 201; the other a 409 saying `says` of what was made.
fn one_made(replies: &[Reply; 2], says: impl Fn(&Value) -> String) {
    let won = usize::from(replies[0].status != StatusCode::CREATED);
    let made = expect(&replies[won], StatusCode::CREATED);
    let lost = &replies[1 - won];
    assert_eq!(lost.status, StatusCode::CONFLICT, "{}", lost.body);
    assert_eq!(detail(lost), says(&made));
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_card_again_is_the_same_old_debt(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, manager, maria) = (&setup.app, setup.manager(), setup.maria.as_str());
    let body = card(setup.natal());
    let made = recorded(app, manager, maria, body.clone()).await;
    paid(app, setup.seller(), (maria, setup.natal()), 1000).await;
    setup.marias_record_changes().await;

    let mut reworded = changed(&body, "/note", json!(" Cartão azul "));
    reworded["lines"][0]["description"] = json!(" Kaiak 100 ml");
    for (app, repeat) in [(app, &body), (app, &reworded), (&setup.next_day, &body)] {
        let again = post_old_debt(app, manager, maria, repeat.clone()).await;
        let again = expect(&again, StatusCode::OK);
        assert_eq!(
            (&again["id"], &again["open_cents"]),
            (&made["id"], &json!(4000))
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_card_with_the_key_is_refused_naming_the_first(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, manager, maria) = (&setup.app, setup.manager(), setup.maria.as_str());
    let body = card(setup.natal());
    let made = id_of(&recorded(app, manager, maria, body.clone()).await);
    let on = |at: &str, value: Value| changed(&body, at, value);
    let (debt, line) = ("OldDebtRequest", "OldDebtLineRequest");
    // Cards have to add up, so an amount never changes alone.
    let adding_up = |at: &str, opening: i64, amount: i64, value: i64| {
        let mut other = on("/opening_cents", json!(opening));
        other["amount_cents"] = json!(amount);
        changed(&other, at, json!(value))
    };
    let mut swapped = body.clone();
    swapped["lines"].as_array_mut().unwrap().swap(0, 1);
    let mut turned = body.clone();
    turned["lines"][0]["kind"] = json!("payment");
    turned["lines"][0]["amount_cents"] = json!(2500);
    turned["lines"][1]["kind"] = json!("purchase");
    turned["lines"][1]["amount_cents"] = json!(6500);
    let changes: Vec<Change> = vec![
        (
            debt,
            "store_id",
            on("/store_id", json!(setup.shop.x.s.jandu)),
        ),
        (
            debt,
            "opening_cents",
            adding_up("/opening_cents", 0, 4000, 0),
        ),
        (
            debt,
            "amount_cents",
            adding_up("/lines/1/amount_cents", 1000, 5500, 2000),
        ),
        (debt, "as_of", on("/as_of", json!("2026-12-06"))),
        (debt, "due_on", on("/due_on", json!("2027-01-10"))),
        (debt, "note", on("/note", Value::Null)),
        (debt, "lines", swapped),
        (line, "kind", turned),
        (
            line,
            "amount_cents",
            adding_up("/lines/0/amount_cents", 0, 5000, 7500),
        ),
        (
            line,
            "happened_on",
            on("/lines/0/happened_on", json!("2026-03-11")),
        ),
        (line, "happened_on", on("/lines/0/happened_on", Value::Null)),
        (
            line,
            "description",
            on("/lines/0/description", json!("Malbec")),
        ),
    ];

    let says = taken(&body, "old debt", &made);
    let mut tried = vec![(setup.ana.as_str(), "customer", body.clone())];
    tried.extend(
        changes
            .iter()
            .map(|(_, field, b)| (maria, *field, b.clone())),
    );
    for (customer, field, other) in tried {
        let reply = post_old_debt(app, setup.owner(), customer, other).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{field} {}", reply.body);
        assert_eq!(detail(&reply), says, "{field}");
    }
    assert_every_property(&[debt, line], &changes);
    // A voided one is still what the key made.
    expect(
        &void_old_debt(app, manager, (maria, &made), None).await,
        StatusCode::OK,
    );
    let after = post_old_debt(app, manager, maria, on("/note", Value::Null)).await;
    assert_eq!(detail(&after), says);
}

/// Two customers' cards racing with one key: the customer's lock doesn't
/// hold the other, so the unique index decides.
#[sqlx::test(migrations = "../../migrations")]
async fn two_customers_cards_racing_for_one_key_make_one(pool: PgPool) {
    let setup = Setup::new(pool.clone()).await;
    let body = card(setup.natal());
    let requests = [&setup.maria, &setup.ana]
        .map(|customer| sending(&setup, (old_debts_of(customer), body.clone())));
    let replies = at_the_insert(&pool, "old_debts", requests).await;
    one_made(&replies, |made| taken(&body, "old debt", &id_of(made)));
}

/// Records of a store the caller can't access: their ids are not hers.
#[sqlx::test(migrations = "../../migrations")]
async fn a_key_taken_in_another_store_names_nothing(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, owner, maria) = (&setup.app, setup.owner(), setup.maria.as_str());
    let jandu = &setup.shop.x.s.jandu;
    let debt = card(jandu);
    recorded(app, owner, maria, debt.clone()).await;
    let payment = payment_body(jandu, "pix", 1000);
    let made = pay_customer(app, owner, maria, payment.clone()).await;
    expect(&made, StatusCode::CREATED);

    let natal = json!(setup.natal());
    let hers = changed(&payment, "/store_id", natal.clone());
    let reply = pay_customer(app, setup.seller(), maria, hers).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(detail(&reply), taken_unseen(&payment));
    let hers = changed(&debt, "/store_id", natal);
    let reply = post_old_debt(app, setup.manager(), maria, hers).await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(detail(&reply), taken_unseen(&debt));
}
