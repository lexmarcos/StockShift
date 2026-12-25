//! A credit card payment's installments over HTTP: asked for a card machine
//! outside InfinitePay, in a sale and in what a customer pays towards their
//! fiado; read from the charge or the payment link otherwise.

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

use support::catalog::{expect, id_of};
use support::client::Reply;
use support::fiado::{account, pay_customer, payment_body, sell_on_fiado};
use support::inventory::{app_at, utc};
use support::links::link_shop;
use support::sales::{
    as_api, cancel, customer_id, exec, pay, pay_credit, post_sale, sale_body, sales_shop, show_sale,
};

const PRICE: i64 = 15990;

fn refused(reply: &Reply, says: &str) {
    let detail = expect(reply, StatusCode::UNPROCESSABLE_ENTITY)["detail"].clone();
    assert_eq!(detail, says);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_credit_card_sale_says_its_installments(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let codes = [shop.natal_codes[0].as_str()];
    let missing = "payments[0].card_installments is required for a credit_card payment made on \
                   another card machine: 1..12 (1 = paid at once)";
    let mut debit = pay("debit_card", PRICE);
    debit["card_installments"] = json!(1);
    for (row, says) in [
        (pay("credit_card", PRICE), missing),
        (
            pay_credit(PRICE, 13),
            "payments[0].card_installments must be 1..12, got 13",
        ),
        (
            debit,
            "payments[0].card_installments only goes with a credit_card payment without charge_id",
        ),
    ] {
        let body = sale_body(&s.natal, &codes, json!([row]));
        refused(&post_sale(&app, &s.shop.seller, body).await, says);
    }

    let rows = json!([pay_credit(10000, 3), pay("debit_card", 5990)]);
    let body = sale_body(&s.natal, &codes, rows);
    let sale = expect(
        &post_sale(&app, &s.shop.seller, body).await,
        StatusCode::CREATED,
    );
    assert_eq!(sale["payments"][0]["card_installments"], 3);
    assert_eq!(sale["payments"][0]["charge"], Value::Null);
    assert_eq!(sale["payments"][1]["card_installments"], Value::Null);

    // A refund doesn't ask, and doesn't take one.
    let sale = id_of(&sale);
    refused(
        &cancel(&app, &s.shop.manager, &sale, json!([pay_credit(PRICE, 3)])).await,
        "refunds[0].card_installments only goes with a credit_card payment without charge_id",
    );
    let back = json!([pay("credit_card", PRICE)]);
    let cancelled = cancel(&app, &s.shop.manager, &sale, back).await;
    expect(&cancelled, StatusCode::OK);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_customers_credit_card_payment_says_its_installments(pool: PgPool) {
    let app = app_at(pool, utc(2026, Month::December, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let seller = &s.shop.seller;
    let maria = customer_id(&app, seller, "Maria").await;
    let codes = [shop.natal_codes[0].as_str()];
    let terms = (PRICE, 1, "2027-01-10");
    sell_on_fiado(&app, seller, (&s.natal, &codes), &maria, terms).await;

    let mut body = payment_body(&s.natal, "credit_card", 5000);
    refused(
        &pay_customer(&app, seller, &maria, body.clone()).await,
        "card_installments is required for a credit_card payment made on another card machine: \
         1..12 (1 = paid at once)",
    );
    body["card_installments"] = json!(2);
    let receipt = pay_customer(&app, seller, &maria, body.clone()).await;
    let receipt = expect(&receipt, StatusCode::CREATED);
    assert_eq!(receipt["card_installments"], 2);
    // The same key again: the same receipt.
    let again = pay_customer(&app, seller, &maria, body).await;
    assert_eq!(expect(&again, StatusCode::OK), receipt);

    let mut pix = payment_body(&s.natal, "pix", 5000);
    pix["card_installments"] = json!(1);
    refused(
        &pay_customer(&app, seller, &maria, pix).await,
        "card_installments only goes with a credit_card payment without charge_id",
    );
    let shown = expect(&account(&app, seller, &maria).await, StatusCode::OK);
    assert_eq!(shown["payments"], json!([receipt]));
}

/// InfinitePay's own confirmation (not reachable over HTTP yet) knows the
/// installments; the sale reads them from the link.
#[sqlx::test(migrations = "../../migrations")]
async fn a_payment_link_sale_reads_the_links_installments(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let app = x.app(Duration::HOUR);
    let link = id_of(&x.link(&[0]).await);
    let mut tx = as_api(&x.pool, &app, x.seller()).await;
    // Its notice isn't the app role's to give (0026).
    exec(&mut tx, "RESET ROLE".to_owned()).await;
    exec(
        &mut tx,
        format!(
            "SELECT sales_settle_payment_link('{link}', '2026-03-10 16:00:00Z', 'infinitepay',
                                              'credit_card', {PRICE}, 6::smallint, 'slug-1',
                                              'nsu-1', NULL)"
        ),
    )
    .await;
    let (sale,): (uuid::Uuid,) =
        sqlx::query_as("SELECT sale_id FROM payment_links WHERE sale_id IS NOT NULL")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
    tx.commit().await.unwrap();

    let shown = show_sale(&app, x.seller(), &sale.to_string()).await;
    let shown = expect(&shown, StatusCode::OK);
    assert_eq!(shown["payments"][0]["payment_link"]["id"], json!(link));
    assert_eq!(shown["payments"][0]["card_installments"], 6);
}
