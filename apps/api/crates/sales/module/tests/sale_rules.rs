//! Migrations 0021–0022: their rules, tried directly against the database as the app
//! role (or the superuser where a rule binds every role): a unit is sold
//! only into a live sale of its store and not expired on the sale's date,
//! goes back only once its sale is cancelled, is in at most one live sale;
//! a sale adds up at commit; cancelling happens once, with refunds summing
//! to what was received; fiado needs a customer (0024).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

use support::*;

struct Shop {
    acme: Company,
    seller: Uuid,
    natal: Uuid,
    jandu: Uuid,
    variant: Uuid,
}

/// Natal (the seller's) and Janduís; units `codes` in stock in Natal.
async fn shop(pool: &PgPool, codes: &[String]) -> Shop {
    let acme = company(pool, "ana@acme.test").await;
    let seller = member(pool, &acme, "seller").await;
    let natal = store(pool, &acme, "Natal", &[seller]).await;
    let jandu = store(pool, &acme, "Janduís", &[seller]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    if !codes.is_empty() {
        receive(pool, &acme, acme.owner, (natal, variant), codes).await;
    }
    Shop {
        acme,
        seller,
        natal,
        jandu,
        variant,
    }
}

async fn seller_tx(pool: &PgPool, shop: &Shop) -> Tx {
    as_actor(pool, &shop.acme, shop.seller).await
}

/// A committed sale of `code` in Natal.
async fn sold(pool: &PgPool, shop: &Shop, code: &str) -> Uuid {
    let mut tx = seller_tx(pool, shop).await;
    let sale = sell_fully(&mut tx, shop.natal, code).await.unwrap();
    tx.commit().await.unwrap();
    sale
}

fn cancel_sql(sale: Uuid) -> String {
    format!("UPDATE sales SET status = 'cancelled' WHERE id = '{sale}'")
}

fn refund_sql(sale: Uuid, store: Uuid, cents: i64) -> String {
    format!(
        "INSERT INTO sale_refunds (tenant_id, sale_id, store_id, position, method, amount_cents)
         VALUES (current_tenant_id(), '{sale}', '{store}', 0, 'pix', {cents})"
    )
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_is_sold_only_into_a_live_sale_of_its_store(pool: PgPool) {
    let shop = shop(&pool, &[code(1)]).await;
    let mut tx = seller_tx(&pool, &shop).await;
    let no_sale = format!(
        "UPDATE units SET status = 'sold' WHERE code = '{}'",
        code(1)
    );
    assert_eq!(code_of(&run(&mut tx, &no_sale).await.unwrap_err()), "SSUNT");

    let mut tx = seller_tx(&pool, &shop).await;
    let other_store = sale_in(&mut tx, shop.jandu).await.unwrap();
    let refused = run(&mut tx, &sell_sql(&code(1), other_store)).await;
    assert_eq!(
        code_of(&refused.unwrap_err()),
        "SSUNT",
        "a sale of another store"
    );

    let mut tx = seller_tx(&pool, &shop).await;
    let cancelled = sale_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &cancel_sql(cancelled)).await.unwrap();
    let refused = run(&mut tx, &sell_sql(&code(1), cancelled)).await;
    assert_eq!(code_of(&refused.unwrap_err()), "SSUNT", "a cancelled sale");

    let mut tx = seller_tx(&pool, &shop).await;
    let live = sale_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &sell_sql(&code(1), live)).await.unwrap();
}

/// Expired = the lot's expiry is before the sale's date in
/// America/Fortaleza (UTC-3); the date comes from the sale's sold_at (the
/// API's clock), not from the database's now().
#[sqlx::test(migrations = "../../../migrations")]
async fn an_expired_unit_is_refused_on_the_sales_date(pool: PgPool) {
    let shop = shop(&pool, &[]).await;
    let mut setup = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    receive_in(
        &mut setup,
        shop.natal,
        shop.variant,
        Some("2026-06-30"),
        &[code(2)],
    )
    .await
    .unwrap();
    setup.commit().await.unwrap();
    for (sold_at, expired) in [
        ("2026-07-01 02:59:59+00", false),
        ("2026-07-01 03:00:00+00", true),
    ] {
        let mut tx = seller_tx(&pool, &shop).await;
        // sold_at as the API writes it: its clock's instant, never now().
        let sale = Uuid::now_v7();
        let header = format!(
            "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, subtotal_cents,
                                discount_cents, total_cents, sold_at)
             VALUES ('{sale}', current_tenant_id(), '{}', uuidv7(), 1000, 0, 1000, '{sold_at}')",
            shop.natal
        );
        run(&mut tx, &header).await.unwrap();
        let result = run(&mut tx, &sell_sql(&code(2), sale)).await;
        match expired {
            true => assert_eq!(code_of(&result.unwrap_err()), "SSUNT", "{sold_at}"),
            false => result.unwrap(),
        }
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_sale_adds_up_at_commit(pool: PgPool) {
    let shop = shop(&pool, &[code(1)]).await;
    let line = |sale: Uuid, cents: i64| {
        format!(
            "INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                                     unit_price_cents, unit_cost_cents)
             SELECT tenant_id, '{sale}', store_id, id, code, variant_id, lot_id, {cents}, cost_cents
             FROM units WHERE code = '{}'",
            code(1)
        )
    };
    let payment = |sale: Uuid, store: Uuid, cents: i64| {
        format!(
            "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents)
             VALUES (uuidv7(), current_tenant_id(), '{sale}', '{store}', 0, 'cash', {cents})"
        )
    };
    // (price on the line, payment, what the commit says)
    for (price, paid, refused) in [(1000, 999, "SSSUM"), (999, 1000, "SSSUM")] {
        let mut tx = seller_tx(&pool, &shop).await;
        let sale = sale_in(&mut tx, shop.natal).await.unwrap();
        run(&mut tx, &sell_sql(&code(1), sale)).await.unwrap();
        run(&mut tx, &line(sale, price)).await.unwrap();
        run(&mut tx, &payment(sale, shop.natal, paid))
            .await
            .unwrap();
        assert_eq!(
            code_of(&tx.commit().await.unwrap_err()),
            refused,
            "{price} {paid}"
        );
    }
    // No line at all; a line whose unit this sale didn't sell.
    let mut tx = seller_tx(&pool, &shop).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &payment(sale, shop.natal, 1000))
        .await
        .unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSSUM");
    // Empty and free: every sum agrees (0 = 0), only the line count refuses.
    let mut tx = seller_tx(&pool, &shop).await;
    let empty = format!(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, subtotal_cents,
                            discount_cents, total_cents, sold_at)
         VALUES (uuidv7(), current_tenant_id(), '{}', uuidv7(), 0, 0, 0, now())",
        shop.natal
    );
    run(&mut tx, &empty).await.unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSSUM");
    // The total is the subtotal less the discount (CHECK, at once).
    let mut tx = seller_tx(&pool, &shop).await;
    let off_by_one = empty.replace("0, 0, 0, now()", "1000, 100, 901, now()");
    assert_eq!(
        code_of(&run(&mut tx, &off_by_one).await.unwrap_err()),
        "23514"
    );
    let mut tx = seller_tx(&pool, &shop).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &line(sale, 1000)).await.unwrap();
    run(&mut tx, &payment(sale, shop.natal, 1000))
        .await
        .unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSSAL");
    // Sold without its line: the deferred foreign key.
    let mut tx = seller_tx(&pool, &shop).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &sell_sql(&code(1), sale)).await.unwrap();
    let refused = tx.commit().await.unwrap_err();
    assert!(
        ["23503", "SSSUM"].contains(&code_of(&refused).as_str()),
        "{refused}"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_is_in_at_most_one_live_sale(pool: PgPool) {
    let shop = shop(&pool, &[code(1)]).await;
    sold(&pool, &shop, &code(1)).await;
    let mut tx = seller_tx(&pool, &shop).await;
    let second = sale_in(&mut tx, shop.natal).await.unwrap();
    let line = format!(
        "INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                                 unit_price_cents, unit_cost_cents)
         SELECT tenant_id, '{second}', store_id, id, code, variant_id, lot_id, 1000, cost_cents
         FROM units WHERE code = '{}'",
        code(1)
    );
    let refused = run(&mut tx, &line).await.unwrap_err();
    assert_eq!(
        refused.as_database_error().unwrap().constraint(),
        Some("sale_lines_one_live_key")
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_sold_unit_goes_back_only_once_its_sale_is_cancelled(pool: PgPool) {
    let shop = shop(&pool, &[code(1)]).await;
    let sale = sold(&pool, &shop, &code(1)).await;
    let back = format!(
        "UPDATE units SET status = 'in_stock', sale_id = NULL WHERE code = '{}'",
        code(1)
    );
    let mut tx = seller_tx(&pool, &shop).await;
    assert_eq!(code_of(&run(&mut tx, &back).await.unwrap_err()), "SSUNT");

    let mut tx = seller_tx(&pool, &shop).await;
    run(&mut tx, &cancel_sql(sale)).await.unwrap();
    assert_eq!(
        code_of(&tx.commit().await.unwrap_err()),
        "SSSAL",
        "cancelled, but its unit is still sold"
    );
    // A live sale changes only by being cancelled: not even to itself.
    let mut tx = seller_tx(&pool, &shop).await;
    let still_live = cancel_sql(sale).replace("'cancelled'", "'completed'");
    assert_eq!(
        code_of(&run(&mut tx, &still_live).await.unwrap_err()),
        "SSSAL"
    );
    let mut tx = seller_tx(&pool, &shop).await;
    run(&mut tx, &cancel_sql(sale)).await.unwrap();
    let keeps_sale = back.replace(", sale_id = NULL", "");
    assert_eq!(
        code_of(&run(&mut tx, &keeps_sale).await.unwrap_err()),
        "23514",
        "back in stock still naming its sale (units_sale_matches_status)"
    );
    let mut tx = seller_tx(&pool, &shop).await;
    run(&mut tx, &cancel_sql(sale)).await.unwrap();
    run(&mut tx, &back).await.unwrap();
    run(&mut tx, &refund_sql(sale, shop.natal, 999))
        .await
        .unwrap();
    assert_eq!(
        code_of(&tx.commit().await.unwrap_err()),
        "SSSUM",
        "refunds short"
    );

    let mut tx = seller_tx(&pool, &shop).await;
    run(&mut tx, &cancel_sql(sale)).await.unwrap();
    run(&mut tx, &back).await.unwrap();
    run(&mut tx, &refund_sql(sale, shop.natal, 1000))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let mut tx = seller_tx(&pool, &shop).await;
    assert_eq!(
        code_of(&run(&mut tx, &cancel_sql(sale)).await.unwrap_err()),
        "SSSAL"
    );
    let mut tx = seller_tx(&pool, &shop).await;
    let lines =
        format!("SELECT count(*) FROM sale_lines WHERE sale_id = '{sale}' AND state = 'returned'");
    assert_eq!(count(&mut tx, &lines).await, 1);
    let kinds = format!(
        "SELECT count(*) FROM unit_movements WHERE reference_kind = 'sale' AND reference_id = '{sale}'
           AND kind IN ('sold', 'returned')"
    );
    assert_eq!(
        count(&mut tx, &kinds).await,
        2,
        "sold and returned, both naming the sale"
    );
}

/// A refund only comes with the cancellation.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_live_sale_takes_no_refund(pool: PgPool) {
    let shop = shop(&pool, &[code(1)]).await;
    let sale = sold(&pool, &shop, &code(1)).await;
    let mut tx = seller_tx(&pool, &shop).await;
    let refused = run(&mut tx, &refund_sql(sale, shop.natal, 1000)).await;
    assert_eq!(code_of(&refused.unwrap_err()), "SSSAL");
}

/// Fiado (0024) needs the sale's customer; archived customers don't buy.
#[sqlx::test(migrations = "../../../migrations")]
async fn fiado_needs_a_customer_and_archived_customers_dont_buy(pool: PgPool) {
    let shop = shop(&pool, &[code(1)]).await;
    let mut tx = seller_tx(&pool, &shop).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    let fiado = format!(
        "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents,
                                    installment_count, first_due_on)
         VALUES (uuidv7(), current_tenant_id(), '{sale}', '{}', 0, 'fiado', 1000, 2,
                 inventory_local_date(now()))",
        shop.natal
    );
    let refused = run(&mut tx, &fiado).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSFIA", "{refused}");

    let customer = Uuid::now_v7();
    let mut tx = seller_tx(&pool, &shop).await;
    let insert = format!(
        "INSERT INTO customers (id, tenant_id, name) VALUES ('{customer}', current_tenant_id(), 'Maria')"
    );
    run(&mut tx, &insert).await.unwrap();
    run(
        &mut tx,
        &format!("UPDATE customers SET archived = true WHERE id = '{customer}'"),
    )
    .await
    .unwrap();
    let sale = format!(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, customer_id, subtotal_cents,
                            discount_cents, total_cents, sold_at)
         VALUES (uuidv7(), current_tenant_id(), '{}', uuidv7(), '{customer}', 0, 0, 0, now())",
        shop.natal
    );
    assert_eq!(code_of(&run(&mut tx, &sale).await.unwrap_err()), "SSCUS");
}

/// Lines, payments and refunds are insert-only; a sale changes only by
/// being cancelled; a unit's sale reference moves only with sell/return.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_cant_rewrite_a_sale(pool: PgPool) {
    let shop = shop(&pool, &[code(1), code(2)]).await;
    let sale = sold(&pool, &shop, &code(1)).await;
    let denied = [
        "UPDATE sale_lines SET unit_price_cents = 1".to_owned(),
        "UPDATE sale_lines SET state = 'returned'".to_owned(),
        "DELETE FROM sale_lines".to_owned(),
        "UPDATE sale_payments SET amount_cents = 1".to_owned(),
        "DELETE FROM sales".to_owned(),
        format!("UPDATE sales SET total_cents = 0 WHERE id = '{sale}'"),
        format!("UPDATE sales SET cancelled_by = created_by WHERE id = '{sale}'"),
    ];
    for sql in denied {
        let mut tx = seller_tx(&pool, &shop).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            PERMISSION_DENIED,
            "{sql}"
        );
    }
    let mut tx = seller_tx(&pool, &shop).await;
    let steal = format!(
        "UPDATE units SET sale_id = '{sale}' WHERE code = '{}'",
        code(2)
    );
    assert_eq!(code_of(&run(&mut tx, &steal).await.unwrap_err()), "SSUNT");
}
