//! sales-domain agrees with the database: the phone rule exactly (Rust and
//! `sales_phone_is_valid` accept the same canonical digits), customer names
//! at least as strictly as `catalog_text_ok`, totals the sales CHECKs
//! accept, payment methods the CHECKs accept (fiado only with its
//! installment terms, since 0024), and the status transition the update
//! guard allows.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::Money;
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sales_domain::{
    CustomerName, Discount, MAX_CUSTOMER_NAME_CHARS, PaymentMethod, Phone, SaleStatus, SaleTotals,
};
use sqlx::PgPool;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

use support::*;

const SAMPLES: usize = 2_000;

fn samples<T: std::fmt::Debug>(strategy: impl Strategy<Value = T>) -> Vec<T> {
    let mut runner = TestRunner::deterministic();
    (0..SAMPLES)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

async fn sql_bool(pool: &PgPool, sql: &'static str, value: &str) -> bool {
    let (ok,): (Option<bool>,) = sqlx::query_as(sql)
        .bind(value)
        .fetch_one(pool)
        .await
        .unwrap();
    ok.unwrap_or(false)
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_accept_the_same_phones(pool: PgPool) {
    let strategy = proptest::prop_oneof![
        "[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})".boxed(),
        "[0-9]{9,12}".boxed(),
        "[0-9 ()+-]{0,14}".boxed(),
    ];
    let mut valid = 0;
    for raw in samples(strategy) {
        let rust = Phone::parse(&raw).is_ok_and(|phone| phone.as_str() == raw);
        let sql = sql_bool(&pool, "SELECT sales_phone_is_valid($1)", &raw).await;
        assert_eq!(rust, sql, "{raw:?}");
        valid += usize::from(sql);
    }
    assert!(valid > 100, "only {valid} valid samples");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn customer_names_rust_accepts_pass_the_check(pool: PgPool) {
    let long: &'static str = format!(".{{{}}}", MAX_CUSTOMER_NAME_CHARS + 2).leak();
    let strategy = proptest::prop_oneof![
        "\\PC{0,20}".boxed(),
        long.boxed(),
        "[ a-zA-Zçã\n\t]{0,8}".boxed()
    ];
    for raw in samples(strategy) {
        let Ok(name) = CustomerName::parse(&raw) else {
            continue;
        };
        let ok = sql_bool(
            &pool,
            "SELECT catalog_text_ok($1, 120, false)",
            name.as_str(),
        )
        .await;
        assert!(ok, "{raw:?}");
    }
}

/// Domain-computed totals go into a real sale row (immediate CHECKs); a
/// discount the domain refuses is refused by the CHECK too.
#[sqlx::test(migrations = "../../../migrations")]
async fn totals_the_domain_computes_pass_the_checks(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &acme, "Natal", &[]).await;
    let prices = proptest::collection::vec(0i64..=100_000, 1..=5);
    let cases = samples((prices, 0u16..=10_000, 0i64..=600_000))
        .into_iter()
        .take(300);
    for (prices, bp, cents) in cases {
        let money = prices.iter().map(|&c| Money::from_cents(c).unwrap());
        for discount in [
            Discount::percent(f64::from(bp) / 100.0).unwrap(),
            Discount::cents(cents).unwrap(),
        ] {
            let rust = SaleTotals::compute(money.clone(), discount);
            let subtotal: i64 = prices.iter().sum();
            let (discount_cents, total) = match &rust {
                Ok(t) => (t.discount.cents(), t.total.cents()),
                Err(_) => (cents, subtotal - cents),
            };
            let mut tx = as_superuser(&pool, &acme).await;
            let sql = format!(
                "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, subtotal_cents,
                                    discount_cents, total_cents, sold_at)
                 VALUES (uuidv7(), current_tenant_id(), '{natal}', uuidv7(), {subtotal},
                         {discount_cents}, {total}, now())"
            );
            let sql_ok = run(&mut tx, &sql).await.is_ok();
            assert_eq!(rust.is_ok(), sql_ok, "{prices:?} {discount:?}");
        }
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn payment_methods_and_the_status_match_the_schema(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &acme, "Natal", &[]).await;
    for method in PaymentMethod::ALL {
        let mut tx = as_superuser(&pool, &acme).await;
        let sale = sale_in(&mut tx, natal).await.unwrap();
        let sql = format!(
            "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents)
             VALUES (uuidv7(), current_tenant_id(), '{sale}', '{natal}', 0, '{}', 1)",
            method.as_str()
        );
        let refused = run(&mut tx, &sql).await.err();
        let refused_by = refused
            .as_ref()
            .and_then(|e| e.as_database_error()?.constraint());
        // The method CHECK takes every method; two need more than the row has.
        let needs = match method {
            PaymentMethod::Fiado => Some("sale_payments_fiado_terms"),
            PaymentMethod::CreditCard => Some("sale_payments_card_installments_known"),
            PaymentMethod::Cash | PaymentMethod::Pix | PaymentMethod::DebitCard => None,
        };
        assert_eq!(refused_by, needs, "{method:?}: {refused:?}");
        assert_eq!(
            refused.is_some(),
            needs.is_some(),
            "{method:?}: {refused:?}"
        );
    }
    for from in SaleStatus::ALL {
        let mut tx = as_superuser(&pool, &acme).await;
        let sale = sale_in(&mut tx, natal).await.unwrap();
        if from == SaleStatus::Cancelled {
            run(
                &mut tx,
                &format!("UPDATE sales SET status = 'cancelled' WHERE id = '{sale}'"),
            )
            .await
            .unwrap();
        }
        let cancel = format!("UPDATE sales SET status = 'cancelled' WHERE id = '{sale}'");
        let sql_ok = run(&mut tx, &cancel).await.is_ok();
        assert_eq!(from.cancel().is_ok(), sql_ok, "{from:?}");
        assert_eq!(SaleStatus::parse(from.as_str()), Some(from));
    }
}
