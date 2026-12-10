//! Migration 0024 (fiado), tried directly against the database: the plan
//! and the allocation agree with sales-domain on generated cases; the
//! database writes the installments, settles payments oldest first within
//! the receiver's stores, voids on cancel, and refuses what doesn't add up.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::Money;
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sales_domain::{InstallmentTerms, RawTerms, SalesRuleError, allocate, plan};
use sqlx::PgPool;
use time::{Date, Duration, Month};

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/fiado.rs"]
mod fiado;

use fiado::*;
use support::*;

fn samples<T: std::fmt::Debug>(strategy: impl Strategy<Value = T>, n: usize) -> Vec<T> {
    let mut runner = TestRunner::deterministic();
    (0..n)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

/// sales_installment_due_on / sales_installment_amount = sales_domain::plan.
#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_plan_installments_alike(pool: PgPool) {
    let start = Date::from_calendar_date(2000, Month::January, 1).unwrap();
    let days = proptest::prop_oneof![0i64..73_000, (0i64..200).prop_map(|m| m * 30 + 29)];
    let cases = samples((1i64..=2_000_000, 1u8..=12, days), 600);
    for (amount, count, offset) in cases {
        let first = start + Duration::days(offset);
        let first_text = kernel::calendar_date::format(first);
        let raw = RawTerms {
            count: i64::from(count),
            first_due_on: &first_text,
        };
        let terms = InstallmentTerms::parse(0, raw).unwrap();
        let Ok(rust) = plan(Money::from_cents(amount).unwrap(), terms) else {
            assert!(amount < i64::from(count));
            continue;
        };
        let rust: Vec<(String, i64)> = rust
            .iter()
            .map(|i| (kernel::calendar_date::format(i.due_on), i.amount.cents()))
            .collect();
        let sql: Vec<(String, i64)> = sqlx::query_as(
            "SELECT sales_installment_due_on($1, n)::text, sales_installment_amount($2, $3, n)
             FROM generate_series(1, $3) AS n ORDER BY n",
        )
        .bind(first)
        .bind(amount)
        .bind(i32::from(count))
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(rust, sql, "{amount} in {count} from {first_text}");
    }
}

/// sales_allocate = sales_domain::allocate, refusal message included.
#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_allocate_alike(pool: PgPool) {
    let owed = proptest::collection::vec(proptest::prop_oneof![1i64..=5, 1i64..=100_000], 0..=12);
    for (owed, amount) in samples((owed, 1i64..=400_000), 800) {
        let money: Vec<Money> = owed
            .iter()
            .map(|&c| Money::from_cents(c).unwrap())
            .collect();
        let rust = allocate(Money::from_cents(amount).unwrap(), &money);
        let sql: Result<(Vec<i64>,), sqlx::Error> = sqlx::query_as("SELECT sales_allocate($1, $2)")
            .bind(amount)
            .bind(&owed)
            .fetch_one(&pool)
            .await;
        match (rust, sql) {
            (Ok(shares), Ok((sql,))) => {
                let shares: Vec<i64> = shares.iter().map(|m| m.cents()).collect();
                assert_eq!(shares, sql, "{amount} over {owed:?}");
            }
            (Err(refused @ SalesRuleError::Overpayment { .. }), Err(error)) => {
                assert_eq!(code_of(&error), "SSPAY");
                let message = error.as_database_error().unwrap().message().to_owned();
                assert_eq!(refused.to_string(), message);
            }
            (rust, sql) => panic!("{amount} over {owed:?}: {rust:?} vs {sql:?}"),
        }
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_database_writes_the_installments_from_the_terms(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let sale = FiadoSale::new(&shop, &code(1), (600, 3, "2027-01-31"))
        .sold_at("2026-12-10 12:00:00+00")
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(
        installments(&mut tx, sale).await,
        [
            (1, "2027-01-31".to_owned(), 200, false),
            (2, "2027-02-28".to_owned(), 200, false),
            (3, "2027-03-31".to_owned(), 200, false),
        ]
    );
    for sql in [
        format!("UPDATE sale_installments SET amount_cents = 1 WHERE sale_id = '{sale}'"),
        format!("UPDATE sale_installments SET voided_at = now() WHERE sale_id = '{sale}'"),
        format!("DELETE FROM sale_installments WHERE sale_id = '{sale}'"),
        format!(
            "INSERT INTO sale_installments (tenant_id, sale_id, store_id, customer_id, payment_id,
                                            number, due_on, amount_cents)
             SELECT tenant_id, sale_id, store_id, customer_id, payment_id, 4, due_on, 1
             FROM sale_installments WHERE sale_id = '{sale}' AND number = 1"
        ),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let refused = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code_of(&refused), PERMISSION_DENIED, "{sql}");
    }
}

/// From the sale's date in America/Fortaleza (UTC-3) to 12 months later.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_first_due_date_is_from_the_sales_date_to_a_year_later(pool: PgPool) {
    let shop = fiado_shop(&pool, 4).await;
    let local_dec_10 = "2026-12-11 02:59:59+00";
    let cases = [
        ("2026-12-10", true),
        ("2026-12-09", false),
        ("2027-12-10", true),
        ("2027-12-11", false),
    ];
    for (n, (first, accepted)) in (1u16..).zip(cases) {
        let result = FiadoSale::new(&shop, &code(n), (500, 2, first))
            .sold_at(local_dec_10)
            .commit(&pool, shop.seller)
            .await;
        match accepted {
            true => assert!(result.is_ok(), "{first}: {result:?}"),
            false => assert_eq!(code_of(&result.unwrap_err()), "SSFIA", "{first}"),
        }
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn fiado_terms_go_only_on_one_fiado_row_and_split_into_whole_cents(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let refusals = [
        ("fiado", "NULL, NULL", "sale_payments_fiado_terms"),
        (
            "cash",
            "2, inventory_local_date(now())",
            "sale_payments_fiado_terms",
        ),
        ("fiado", "2, NULL", "sale_payments_fiado_terms"),
        (
            "fiado",
            "13, inventory_local_date(now())",
            "sale_payments_installment_count_check",
        ),
    ];
    for (method, terms, constraint) in refusals {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let sale = sale_for(&mut tx, &shop, "now()").await;
        let refused = run(&mut tx, &payment_sql(sale, (1, method, 600), terms))
            .await
            .unwrap_err();
        let db = refused.as_database_error().unwrap();
        assert_eq!(db.constraint(), Some(constraint), "{method} {terms}");
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sale_for(&mut tx, &shop, "now()").await;
    let terms = "3, inventory_local_date(now())";
    let refused = run(&mut tx, &payment_sql(sale, (1, "fiado", 2), terms)).await;
    let refused = refused.unwrap_err();
    let db = refused.as_database_error().unwrap();
    assert_eq!(db.constraint(), Some("sale_payments_fiado_splits"));

    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sale_for(&mut tx, &shop, "now()").await;
    let terms = "1, inventory_local_date(now())";
    run(&mut tx, &payment_sql(sale, (0, "fiado", 500), terms))
        .await
        .unwrap();
    let refused = run(&mut tx, &payment_sql(sale, (1, "fiado", 500), terms)).await;
    let refused = refused.unwrap_err();
    let db = refused.as_database_error().unwrap();
    assert_eq!(db.constraint(), Some("sale_payments_one_fiado_key"));
}

/// Oldest due date first; same due date: the older sale; same sale: the
/// lower number. Short payments stop part-way; more than owed is refused.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_settles_the_oldest_installments_first(pool: PgPool) {
    let shop = fiado_shop(&pool, 3).await;
    let later = FiadoSale::new(&shop, &code(1), (300, 3, "2027-01-10"))
        .sold_at("2026-12-10 15:00:00+00")
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let older = FiadoSale::new(&shop, &code(2), (200, 2, "2027-01-10"))
        .sold_at("2026-12-10 13:00:00+00")
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let earliest = FiadoSale::new(&shop, &code(3), (50, 1, "2026-12-20"))
        .sold_at("2026-12-10 16:00:00+00")
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let paid = pay(&pool, &shop, shop.seller, 330).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(
        allocations(&mut tx, paid).await,
        [
            (earliest, 1, 50),
            (older, 1, 100),
            (later, 1, 100),
            (older, 2, 80)
        ],
        "Dec 20, then Jan 10 by sale age, then the next month"
    );
    let refused = pay(&pool, &shop, shop.seller, 221).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSPAY");
    assert_eq!(
        refused.as_database_error().unwrap().message(),
        "a payment of 221 cents is more than the 220 cents the customer owes"
    );
    pay(&pool, &shop, shop.seller, 220).await.unwrap();
    let refused = pay(&pool, &shop, shop.seller, 1).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSPAY", "nothing left to owe");
}

/// A payment received by someone who works only in Natal settles only
/// Natal's installments: Janduís' are neither counted nor touched.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_settles_only_installments_its_receiver_reaches(pool: PgPool) {
    let shop = fiado_shop(&pool, 2).await;
    receive(
        &pool,
        &shop.acme,
        shop.acme.owner,
        (shop.jandu, shop.variant),
        &[code(9)],
    )
    .await;
    let jandu = FiadoSale::new(&shop, &code(9), (400, 1, "2026-12-15"))
        .in_store(shop.jandu)
        .commit(&pool, shop.acme.owner)
        .await
        .unwrap();
    let natal = FiadoSale::new(&shop, &code(1), (300, 1, "2027-01-15"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let refused = pay(&pool, &shop, shop.seller, 301).await.unwrap_err();
    assert_eq!(
        refused.as_database_error().unwrap().message(),
        "a payment of 301 cents is more than the 300 cents the customer owes"
    );
    let paid = pay(&pool, &shop, shop.seller, 300).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    assert_eq!(allocations(&mut tx, paid).await, [(natal, 1, 300)]);
    let paid = pay(&pool, &shop, shop.acme.owner, 400).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    assert_eq!(allocations(&mut tx, paid).await, [(jandu, 1, 400)]);
}

/// Cancelling voids the installments; the refund is what was received:
/// the cash part plus what payments settled of this sale's installments.
#[sqlx::test(migrations = "../../../migrations")]
async fn cancelling_voids_the_installments_and_refunds_what_was_received(pool: PgPool) {
    let shop = fiado_shop(&pool, 2).await;
    let sale = FiadoSale::new(&shop, &code(1), (600, 3, "2027-01-10"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    pay(&pool, &shop, shop.seller, 250).await.unwrap();
    for (refund, outcome) in [(400, Some("SSSUM")), (650, None)] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        return_sale(&mut tx, &code(1)).await.unwrap();
        run(&mut tx, &refund_sql(&shop, sale, refund))
            .await
            .unwrap();
        let committed = tx.commit().await;
        match outcome {
            Some(code) => assert_eq!(code_of(&committed.unwrap_err()), code, "{refund}"),
            None => committed.unwrap(),
        }
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let voided = installments(&mut tx, sale).await;
    assert!(voided.iter().all(|i| i.3), "{voided:?}");
    let refused = pay(&pool, &shop, shop.seller, 1).await.unwrap_err();
    assert_eq!(
        code_of(&refused),
        "SSPAY",
        "nothing owed on a cancelled sale"
    );
}

/// Voided only once, only by cancelling (even the superuser, who has the
/// grants, can't void a live sale's installment).
#[sqlx::test(migrations = "../../../migrations")]
async fn installments_are_voided_only_by_cancelling_their_sale(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let sale = FiadoSale::new(&shop, &code(1), (600, 3, "2027-01-10"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let void = format!("UPDATE sale_installments SET voided_at = now() WHERE sale_id = '{sale}'");
    assert_eq!(code_of(&run(&mut tx, &void).await.unwrap_err()), "SSSAL");
    tx.rollback().await.unwrap();

    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    return_sale(&mut tx, &code(1)).await.unwrap();
    run(&mut tx, &refund_sql(&shop, sale, 400)).await.unwrap();
    tx.commit().await.unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let again = format!(
        "UPDATE sale_installments SET voided_at = voided_at + interval '1 day'
         WHERE sale_id = '{sale}'"
    );
    assert_eq!(
        code_of(&run(&mut tx, &again).await.unwrap_err()),
        "SSSAL",
        "voided once"
    );
}
