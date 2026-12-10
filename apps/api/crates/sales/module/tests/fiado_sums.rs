//! Migration 0024's deferred "adds up" checks, tried as the superuser (who
//! has every grant, so only the checks stand in the way): a fiado row's
//! installments sum to it, a customer payment is settled in full by its
//! allocations, an installment is never settled beyond its amount nor once
//! void. And the app role can't write allocations or rewrite a payment.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/fiado.rs"]
mod fiado;

use fiado::*;
use support::*;

/// A committed sale with 600 cents of fiado in 3 installments.
async fn three_installments(pool: &PgPool, shop: &FiadoShop) -> Uuid {
    FiadoSale::new(shop, &code(1), (600, 3, "2027-01-10"))
        .commit(pool, shop.seller)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_fiado_rows_installments_sum_to_it(pool: PgPool) {
    let shop = fiado_shop(&pool, 2).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let sale = sale_for(&mut tx, &shop, "now()").await;
    run(&mut tx, &sell_sql(&code(2), sale)).await.unwrap();
    run(&mut tx, &line_sql(sale, &code(2))).await.unwrap();
    let terms = "3, inventory_local_date(now())";
    run(&mut tx, &payment_sql(sale, (0, "fiado", 1000), terms))
        .await
        .unwrap();
    let skew = format!(
        "UPDATE sale_installments SET amount_cents = amount_cents + 1
         WHERE sale_id = '{sale}' AND number = 1"
    );
    run(&mut tx, &skew).await.unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSSUM");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_is_settled_in_full_by_its_allocations(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    three_installments(&pool, &shop).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let id = Uuid::now_v7();
    run(&mut tx, &customer_payment_sql(&shop, id, 250))
        .await
        .unwrap();
    let shrink = format!(
        "UPDATE customer_payment_allocations SET amount_cents = amount_cents - 1
         WHERE customer_payment_id = '{id}' AND number = 2"
    );
    run(&mut tx, &shrink).await.unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSSUM");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn an_installment_is_never_settled_beyond_its_amount(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    three_installments(&pool, &shop).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let id = Uuid::now_v7();
    run(&mut tx, &customer_payment_sql(&shop, id, 200))
        .await
        .unwrap();
    // Payment and allocation agree (250 = 250), the installment is 200.
    for sql in [
        format!("UPDATE customer_payments SET amount_cents = 250 WHERE id = '{id}'"),
        format!(
            "UPDATE customer_payment_allocations SET amount_cents = 250
             WHERE customer_payment_id = '{id}'"
        ),
    ] {
        run(&mut tx, &sql).await.unwrap();
    }
    let refused = tx.commit().await.unwrap_err();
    assert_eq!(code_of(&refused), "SSSUM");
    assert!(refused.to_string().contains("is 200 cents"), "{refused}");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_void_installment_takes_no_payment(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let sale = three_installments(&pool, &shop).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let id = Uuid::now_v7();
    run(&mut tx, &customer_payment_sql(&shop, id, 100))
        .await
        .unwrap();
    return_sale(&mut tx, &code(1)).await.unwrap();
    run(&mut tx, &refund_sql(&shop, sale, 500)).await.unwrap();
    let refused = tx.commit().await.unwrap_err();
    assert_eq!(code_of(&refused), "SSSUM");
    assert!(refused.to_string().contains("is void"), "{refused}");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_cant_write_allocations_or_rewrite_payments(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    three_installments(&pool, &shop).await;
    let paid = pay(&pool, &shop, shop.seller, 100).await.unwrap();
    let denied = [
        format!(
            "INSERT INTO customer_payment_allocations (tenant_id, customer_payment_id, customer_id,
                                                       sale_id, store_id, payment_id, number,
                                                       amount_cents)
             SELECT tenant_id, customer_payment_id, customer_id, sale_id, store_id, payment_id,
                    number + 1, 1
             FROM customer_payment_allocations WHERE customer_payment_id = '{paid}'"
        ),
        "UPDATE customer_payment_allocations SET amount_cents = 1".to_owned(),
        "DELETE FROM customer_payment_allocations".to_owned(),
        "UPDATE customer_payments SET amount_cents = 1".to_owned(),
        "DELETE FROM customer_payments".to_owned(),
    ];
    for sql in denied {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            PERMISSION_DENIED,
            "{sql}"
        );
    }
}
