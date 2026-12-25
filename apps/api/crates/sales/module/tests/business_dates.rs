//! Migration 0033 against sales-domain: the day a sale or a customer
//! payment happened is within 60 days of the day it was recorded; expiry,
//! the fiado first due date and what a payment settles follow it, while
//! reservations keep the instant; older rows get their own day.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::calendar_date;
use sales_domain::BusinessDate;
use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/fiado.rs"]
mod fiado;
#[path = "support/links.rs"]
mod links;

use fiado::{FiadoShop, allocations, fiado_shop, line_sql, payment_sql};
use support::*;

/// Last migration without business dates.
const BEFORE_BUSINESS_DATES: i64 = 32;
/// 23:30 on December 9 in America/Fortaleza, already the 10th in UTC.
const LATE_EVENING: &str = "2026-12-10 02:30:00+00";
const NOON_DEC_10: &str = "2026-12-10 15:00:00+00";

/// A sale recorded at `at` that was made on `on` (SQL literals or NULL).
fn sale_sql(sale: Uuid, shop: &FiadoShop, at: &str, on: &str) -> String {
    format!(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, customer_id, subtotal_cents,
                            discount_cents, total_cents, sold_at, sold_on)
         VALUES ('{sale}', current_tenant_id(), '{}', uuidv7(), '{}', 1000, 0, 1000, '{at}', {on})",
        shop.natal, shop.customer
    )
}

/// A payment of `cents` recorded at `at` that was received on `on`.
fn payment_on_sql(id: Uuid, shop: &FiadoShop, cents: i64, (at, on): (&str, &str)) -> String {
    format!(
        "INSERT INTO customer_payments (id, tenant_id, store_id, customer_id, idempotency_key,
                                        method, amount_cents, received_at, received_on)
         VALUES ('{id}', current_tenant_id(), '{}', '{}', uuidv7(), 'pix', {cents}, '{at}', {on})",
        shop.natal, shop.customer
    )
}

async fn date_of(tx: &mut Tx, sql: &str) -> String {
    let (date,): (String,) = sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .fetch_one(&mut **tx)
        .await
        .unwrap();
    date
}

/// A whole sale of `unit` for 1000 cents on fiado, made on `on`, recorded at
/// `at`; one installment due on `first`.
async fn fiado_sale(
    pool: &PgPool,
    shop: &FiadoShop,
    unit: u16,
    (at, on, first): (&str, &str, &str),
) -> Result<Uuid, sqlx::Error> {
    let sale = Uuid::now_v7();
    let mut tx = as_actor(pool, &shop.acme, shop.seller).await;
    run(&mut tx, &sale_sql(sale, shop, at, &format!("'{on}'"))).await?;
    run(&mut tx, &sell_sql(&code(unit), sale)).await?;
    run(&mut tx, &line_sql(sale, &code(unit))).await?;
    let terms = format!("1, '{first}'");
    run(&mut tx, &payment_sql(sale, (0, "fiado", 1000), &terms)).await?;
    tx.commit().await?;
    Ok(sale)
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_take_the_same_dates(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    fiado_sale(&pool, &shop, 1, (NOON_DEC_10, "2026-10-11", "2027-01-10"))
        .await
        .unwrap();
    // Recorded late in the evening: December 9 in Fortaleza is "today".
    let today = calendar_date::parse("2026-12-09").unwrap();
    for (date, fits) in [
        ("2026-10-09", false),
        ("2026-10-10", true), // 60 days back
        ("2026-11-20", true),
        ("2026-12-09", true),
        ("2026-12-10", false), // already tomorrow
    ] {
        let rust = BusinessDate::parse("sold_on", Some(date)).unwrap();
        assert_eq!(rust.recorded_on(today).is_ok(), fits, "{date}");
        let on = format!("'{date}'");
        let sale = sale_sql(Uuid::now_v7(), &shop, LATE_EVENING, &on);
        let paid = payment_on_sql(Uuid::now_v7(), &shop, 1, (LATE_EVENING, &on));
        for sql in [sale, paid] {
            let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
            match run(&mut tx, &sql).await {
                Ok(()) => assert!(fits, "{date}: {sql}"),
                // A day in range can still precede the debt: then SSPAY.
                Err(refused) if fits => assert_eq!(code_of(&refused), "SSPAY", "{date}"),
                Err(refused) => assert_eq!(code_of(&refused), CHECK_VIOLATION, "{date}"),
            }
        }
    }
}

/// A date nobody gave is the record day in Fortaleza, and it never changes.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_absent_date_is_the_record_day_and_none_changes(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let sale = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    run(&mut tx, &sale_sql(sale, &shop, LATE_EVENING, "NULL"))
        .await
        .unwrap();
    let day = format!("SELECT sold_on::text FROM sales WHERE id = '{sale}'");
    assert_eq!(date_of(&mut tx, &day).await, "2026-12-09");
    let moved = format!("UPDATE sales SET sold_on = '2026-12-08' WHERE id = '{sale}'");
    let refused = run(&mut tx, &moved).await.unwrap_err();
    assert_eq!(code_of(&refused), "42501", "{refused}");
}

/// Made while the lot was good, typed in after it expired: it can be sold.
#[sqlx::test(migrations = "../../../migrations")]
async fn expiry_is_judged_on_the_day_it_was_sold(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let mut setup = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let lot = Some("2026-12-05");
    receive_in(&mut setup, shop.natal, shop.variant, lot, &[code(2)])
        .await
        .unwrap();
    setup.commit().await.unwrap();
    for (on, expired) in [("2026-12-05", false), ("2026-12-06", true)] {
        let sale = Uuid::now_v7();
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        run(
            &mut tx,
            &sale_sql(sale, &shop, NOON_DEC_10, &format!("'{on}'")),
        )
        .await
        .unwrap();
        let sold = run(&mut tx, &sell_sql(&code(2), sale)).await;
        match expired {
            true => assert_eq!(code_of(&sold.unwrap_err()), "SSUNT", "{on}"),
            false => sold.unwrap(),
        }
    }
}

/// An earlier date is no way around a link that holds the unit now.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_reservation_holds_whatever_the_date(pool: PgPool) {
    let shop = links::link_shop(&pool, 1).await;
    links::link(&pool, &shop, &[1]).await;
    let sale = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let header = format!(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, subtotal_cents,
                            discount_cents, total_cents, sold_at, sold_on)
         VALUES ('{sale}', current_tenant_id(), '{}', uuidv7(), 1000, 0, 1000, {at},
                 inventory_local_date({at}) - 30)",
        shop.natal,
        at = links::after("1 hour")
    );
    run(&mut tx, &header).await.unwrap();
    let refused = run(&mut tx, &sell_sql(&code(1), sale)).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT");
    assert!(refused.to_string().contains("reserved"), "{refused}");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_first_due_date_counts_from_the_day_it_was_sold(pool: PgPool) {
    let shop = fiado_shop(&pool, 4).await;
    for (unit, first, fits) in [
        (1, "2026-11-19", false),
        (2, "2026-11-20", true),
        (3, "2027-11-20", true),
        (4, "2027-11-21", false),
    ] {
        let when = (NOON_DEC_10, "2026-11-20", first);
        let made = fiado_sale(&pool, &shop, unit, when).await;
        match fits {
            true => drop(made.unwrap()),
            false => assert_eq!(code_of(&made.unwrap_err()), "SSFIA", "{first}"),
        }
    }
}

/// Nobody pays a debt before it exists: the later sale is due first, yet a
/// payment from before it settles only the earlier one.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_settles_only_sales_made_until_its_date(pool: PgPool) {
    let shop = fiado_shop(&pool, 2).await;
    let earlier = (NOON_DEC_10, "2026-11-20", "2027-01-10");
    let earlier = fiado_sale(&pool, &shop, 1, earlier).await.unwrap();
    let later = (NOON_DEC_10, "2026-12-01", "2026-12-20");
    let later = fiado_sale(&pool, &shop, 2, later).await.unwrap();
    let try_pay = |cents: i64, on: &'static str| {
        let (pool, shop) = (&pool, &shop);
        async move {
            let id = Uuid::now_v7();
            let mut tx = as_actor(pool, &shop.acme, shop.seller).await;
            run(&mut tx, &payment_on_sql(id, shop, cents, (NOON_DEC_10, on))).await?;
            let settled = allocations(&mut tx, id).await;
            Ok::<_, sqlx::Error>(settled)
        }
    };
    let before = try_pay(400, "'2026-11-30'").await.unwrap();
    assert_eq!(before, [(earlier, 1, 400)]);
    let same_day = try_pay(1400, "'2026-12-01'").await.unwrap();
    assert_eq!(same_day, [(later, 1, 1000), (earlier, 1, 400)]);
    for (cents, on, says) in [
        (
            1001,
            "'2026-11-30'",
            "a payment of 1001 cents on 2026-11-30 is more than the 1000 cents owed of sales made \
             until then",
        ),
        (
            2001,
            "'2026-12-10'",
            "a payment of 2001 cents is more than the 2000 cents the customer owes",
        ),
    ] {
        let refused = try_pay(cents, on).await.unwrap_err();
        assert_eq!(code_of(&refused), "SSPAY");
        assert!(refused.to_string().contains(says), "{refused}");
    }
}

/// Rows from before 0033 get their own day in Fortaleza; cancelled sales too
/// (the guard on updates refuses to touch those).
#[sqlx::test(migrations = false)]
async fn older_rows_get_the_day_they_were_recorded(pool: PgPool) {
    let migrator = sqlx::migrate!("../../../migrations");
    migrator.run_to(BEFORE_BUSINESS_DATES, &pool).await.unwrap();
    let shop = fiado_shop(&pool, 2).await;
    let mut sales = Vec::new();
    for (unit, at) in [(code(1), LATE_EVENING), (code(2), NOON_DEC_10)] {
        let sale = fiado::FiadoSale::new(&shop, &unit, (1000, 1, "2027-01-10")).sold_at(at);
        sales.push(sale.commit(&pool, shop.seller).await.unwrap());
    }
    let (evening, cancelled) = (sales.remove(0), sales.remove(0));
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    return_sale(&mut tx, &code(2)).await.unwrap();
    tx.commit().await.unwrap();
    let paid = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let pay = fiado::customer_payment_sql(&shop, paid, 100)
        .replace("now()", &format!("'{LATE_EVENING}'"));
    run(&mut tx, &pay).await.unwrap();
    tx.commit().await.unwrap();

    migrator.run(&pool).await.unwrap();

    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    for (sql, day) in [
        (
            format!("SELECT sold_on::text FROM sales WHERE id = '{evening}'"),
            "2026-12-09",
        ),
        (
            format!("SELECT sold_on::text FROM sales WHERE id = '{cancelled}'"),
            "2026-12-10",
        ),
        (
            format!("SELECT received_on::text FROM customer_payments WHERE id = '{paid}'"),
            "2026-12-09",
        ),
    ] {
        assert_eq!(date_of(&mut tx, &sql).await, day);
    }
}
