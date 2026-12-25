//! Migration 0032 against sales-domain: a credit card payment on another
//! card machine says its installments (sales and customer payments alike),
//! one made with a charge or a link never does, and rows from before stay
//! unknown.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sales_domain::{CardInstallments, PaymentMethod, parse_received};
use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/charges.rs"]
mod charges;
#[path = "support/fiado.rs"]
mod fiado;

use support::*;

/// Last migration without `card_installments`.
const BEFORE_CARD_INSTALLMENTS: i64 = 31;
const MONEY_NOW: [PaymentMethod; 4] = [
    PaymentMethod::Cash,
    PaymentMethod::Pix,
    PaymentMethod::DebitCard,
    PaymentMethod::CreditCard,
];

fn counts() -> impl Iterator<Item = Option<i64>> {
    (0..=14).map(Some).chain([None])
}

fn literal(count: Option<i64>) -> String {
    count.map_or("NULL".to_owned(), |count| count.to_string())
}

/// `extra` = ", column" and ", value" of the payment row.
fn sale_payment_sql(sale: Uuid, method: &str, (columns, values): (&str, &str)) -> String {
    format!(
        "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method,
                                    amount_cents{columns})
         VALUES (uuidv7(), current_tenant_id(), '{sale}',
                 (SELECT store_id FROM sales WHERE id = '{sale}'), 0, '{method}', 1000{values})"
    )
}

fn customer_payment_sql(shop: &fiado::FiadoShop, method: &str, count: Option<i64>) -> String {
    format!(
        "INSERT INTO customer_payments (id, tenant_id, store_id, customer_id, idempotency_key,
                                        method, amount_cents, card_installments, received_at)
         VALUES (uuidv7(), current_tenant_id(), '{}', '{}', uuidv7(), '{method}', 100, {}, now())",
        shop.natal,
        shop.customer,
        literal(count)
    )
}

/// Whether the CHECKs took it; any other refusal fails the test.
async fn takes(tx: &mut Tx, sql: &str) -> bool {
    match run(tx, sql).await {
        Ok(()) => true,
        Err(refused) => {
            assert_eq!(code_of(&refused), CHECK_VIOLATION, "{refused}");
            false
        }
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_take_the_same_installments(pool: PgPool) {
    let shop = fiado::fiado_shop(&pool, 1).await;
    fiado::FiadoSale::new(&shop, &code(1), (1000, 1, "2027-01-10"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    for method in MONEY_NOW {
        for count in counts() {
            let (name, value) = (method.as_str(), format!(", {}", literal(count)));
            let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
            let sale = sale_in(&mut tx, shop.natal).await.unwrap();
            let row = sale_payment_sql(sale, name, (", card_installments", &value));
            let rust = CardInstallments::of_payment("", method, None, count).is_ok();
            assert_eq!(takes(&mut tx, &row).await, rust, "sale: {name} {count:?}");

            let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
            let rust = parse_received(name, 100, count).is_ok();
            let sql = takes(&mut tx, &customer_payment_sql(&shop, name, count)).await;
            assert_eq!(sql, rust, "customer: {name} {count:?}");
        }
    }
}

/// The charge has them: a second value could only disagree.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_made_with_a_charge_never_repeats_its_installments(pool: PgPool) {
    let shop = charges::charge_shop(&pool, 0).await;
    let charge = charges::approved(&pool, &shop, 1).await;
    for (count, fits) in [(None, true), (Some(2), false), (Some(3), false)] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let sale = sale_in(&mut tx, shop.natal).await.unwrap();
        let values = format!(", '{charge}', {}", literal(count));
        let columns = ", charge_id, card_installments";
        let row = sale_payment_sql(sale, "credit_card", (columns, &values));
        assert_eq!(takes(&mut tx, &row).await, fits, "{count:?}");
        let rust = CardInstallments::of_payment("", PaymentMethod::CreditCard, Some(charge), count);
        assert_eq!(rust.is_ok(), fits, "{count:?}");
    }
}

/// Credit card rows from before 0032 stay, unknown (NULL); a new one may not.
#[sqlx::test(migrations = false)]
async fn credit_payments_from_before_stay_unknown(pool: PgPool) {
    let migrator = sqlx::migrate!("../../../migrations");
    migrator
        .run_to(BEFORE_CARD_INSTALLMENTS, &pool)
        .await
        .unwrap();
    let shop = fiado::fiado_shop(&pool, 2).await;
    fiado::FiadoSale::new(&shop, &code(1), (1000, 1, "2027-01-10"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &sell_sql(&code(2), sale)).await.unwrap();
    run(&mut tx, &fiado::line_sql(sale, &code(2)))
        .await
        .unwrap();
    run(&mut tx, &sale_payment_sql(sale, "credit_card", ("", "")))
        .await
        .unwrap();
    let paid = fiado::customer_payment_sql(&shop, Uuid::now_v7(), 100);
    run(&mut tx, &paid.replace("'pix'", "'credit_card'"))
        .await
        .unwrap();
    tx.commit().await.unwrap();

    migrator.run(&pool).await.unwrap();

    for table in ["sale_payments", "customer_payments"] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let unknown = format!(
            "SELECT count(*) FROM {table} WHERE method = 'credit_card' AND card_installments IS NULL"
        );
        assert_eq!(count(&mut tx, &unknown).await, 1, "{table}");
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    let bare = sale_payment_sql(sale, "credit_card", ("", ""));
    assert!(!takes(&mut tx, &bare).await, "a new one must know");
}
