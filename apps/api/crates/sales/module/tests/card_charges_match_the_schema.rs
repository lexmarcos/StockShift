//! sales-domain's card charge rules agree with migration 0025: the terms
//! CHECKs and the text shapes exactly, and every status change, with and
//! without a sale paid with the charge.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sales_domain::{ChargeStatus, ChargeTerms, OrderRef, ReturnCodes};
use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/charges.rs"]
mod charges;

use charges::*;
use support::*;

fn samples<T: std::fmt::Debug>(count: usize, strategy: impl Strategy<Value = T>) -> Vec<T> {
    let mut runner = TestRunner::deterministic();
    (0..count)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

async fn accepts(pool: &PgPool, sql: &'static str, value: &str) -> bool {
    let (ok,): (bool,) = sqlx::query_as(sql)
        .bind(value)
        .fetch_one(pool)
        .await
        .unwrap();
    ok
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_charge_the_same_terms(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let methods = proptest::sample::select(vec!["debit_card", "credit_card", "pix"]);
    let cents = (0i64..=13, -1i64..=1).prop_map(|(n, off)| n * 100 + off);
    let mut accepted = 0;
    for (method, cents, count) in samples(400, (methods, cents, 0i64..=13)) {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let terms = format!("'{method}', {cents}, {count}, now()");
        let sql = charge_with_sql(Uuid::now_v7(), shop.natal, 1, &terms);
        let sql_ok = match run(&mut tx, &sql).await {
            Ok(()) => true,
            Err(refused) => {
                assert_eq!(code_of(&refused), CHECK_VIOLATION, "{refused}");
                false
            }
        };
        let rust = ChargeTerms::parse(method, cents, count);
        assert_eq!(
            rust.is_ok(),
            sql_ok,
            "{method} {cents} in {count}: {rust:?}"
        );
        accepted += usize::from(sql_ok);
    }
    assert!(accepted > 50, "only {accepted} accepted");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_take_the_same_refs_and_codes(pool: PgPool) {
    let near = "[0-9A-Za-z-]{19}".prop_map(|rest| format!("ss-{rest}"));
    let refs = proptest::prop_oneof![
        "ss-[2-9a-kmnp-z]{18,20}".boxed(),
        "ss-[2-9a-km-p]{19}\n?".boxed(),
        near.boxed(),
        "\\PC{0,24}".boxed(),
    ];
    let mut valid = 0;
    for raw in samples(1_500, refs) {
        let sql = accepts(&pool, "SELECT sales_order_ref_is_valid($1)", &raw).await;
        assert_eq!(OrderRef::parse(&raw).is_ok(), sql, "{raw:?}");
        valid += usize::from(sql);
    }
    assert!(valid > 100, "only {valid} valid refs");
    let texts = proptest::prop_oneof![
        "[A-Za-z0-9]{0,22}".boxed(),
        "[A-Za-z0-9 _-]{0,32}".boxed(),
        "[A-Za-z0-9 é\n]{1,6}".boxed(),
    ];
    for raw in samples(1_500, texts) {
        let aut = accepts(&pool, "SELECT sales_card_aut_is_valid($1)", &raw).await;
        assert_eq!(ReturnCodes::parse(&raw, None).is_ok(), aut, "aut {raw:?}");
        let brand = accepts(&pool, "SELECT sales_card_brand_is_valid($1)", &raw).await;
        let rust = ReturnCodes::parse("A1", Some(&raw)).is_ok();
        assert_eq!(rust, brand, "brand {raw:?}");
    }
}

/// How the app takes a new charge to `status`.
fn path_to(status: ChargeStatus) -> &'static [&'static str] {
    match status {
        ChargeStatus::Open => &[],
        ChargeStatus::Approved => &["approved"],
        ChargeStatus::Declined => &["declined"],
        ChargeStatus::Refunded => &["approved", "refunded"],
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_status_change_gets_the_same_answer(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let mut n = 0;
    for from in ChargeStatus::ALL {
        for paid in [false, true] {
            if paid && from != ChargeStatus::Approved {
                continue; // only an approved charge pays, and it stays so
            }
            for to in ChargeStatus::ALL {
                n += 1;
                let who = (shop.seller, shop.natal);
                let id = charge_in(&pool, &shop, who, n, path_to(from)).await;
                let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
                if paid {
                    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
                    let facts = (shop.natal, "credit_card", 1000);
                    run(&mut tx, &payment_with_sql(sale, id, facts))
                        .await
                        .unwrap();
                }
                let sql = run(&mut tx, &status_sql(id, to.as_str())).await;
                let rust = from.change(to, paid);
                assert_eq!(
                    rust.is_ok(),
                    sql.is_ok(),
                    "{from:?} -> {to:?}, paid: {paid}"
                );
                if let (Err(why), Err(refused)) = (rust, sql) {
                    assert_eq!(code_of(&refused), "SSCHG", "{refused}");
                    // "it paid a sale" names it in SQL.
                    let why = why.to_string().replace("it paid a sale", "it paid sale ");
                    let said = refused.to_string();
                    let verb = format!("card charge {id} can't be {}: {why}", to.as_str());
                    assert!(said.contains(&verb), "{said} / {verb}");
                }
            }
        }
        assert_eq!(ChargeStatus::parse(from.as_str()), Some(from));
    }
}
