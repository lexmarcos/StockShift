//! The domain rules must be at least as strict as the table CHECKs: a value
//! Rust accepts but Postgres rejects would surface as a 500 at signup.
//! Generated inputs are checked against the real CHECK expressions.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use identity_domain::{Email, Name};
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sqlx::PgPool;

const SAMPLES: usize = 2_000;

/// Same expressions as the CHECKs on users.email / users.display_name /
/// tenants.name (migrations 0001 and 0002).
const EMAIL_CHECK: &str = r"SELECT $1 = lower(btrim($1)) AND $1 ~ '^[^@\s]+@[^@\s]+$'";
const NAME_CHECK: &str = "SELECT length(btrim($1)) > 0";

fn samples(strategy: impl Strategy<Value = String>) -> Vec<String> {
    let mut runner = TestRunner::deterministic();
    (0..SAMPLES)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

async fn db_accepts(pool: &PgPool, check: &'static str, value: &str) -> bool {
    let (ok,): (bool,) = sqlx::query_as(check)
        .bind(value)
        .fetch_one(pool)
        .await
        .unwrap();
    ok
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_email_rust_accepts_passes_the_db_check(pool: PgPool) {
    let strategy = proptest::prop_oneof![
        "[ \\t]{0,2}[A-Za-z0-9.+_-]{1,12}@[A-Za-z0-9.-]{1,12}[ \\t]{0,2}",
        "[!-~]{1,10}@[!-~]{1,10}",
        "\\PC{1,8}@\\PC{1,8}",
    ];
    let mut accepted = 0;
    for raw in samples(strategy) {
        if let Ok(email) = Email::parse(&raw) {
            accepted += 1;
            assert!(
                db_accepts(&pool, EMAIL_CHECK, email.as_str()).await,
                "DB rejects {email:?} (from {raw:?})"
            );
        }
    }
    assert!(
        accepted > SAMPLES / 3,
        "only {accepted} samples accepted: the generator proves little"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_name_rust_accepts_passes_the_db_check(pool: PgPool) {
    let strategy = proptest::prop_oneof![
        "\\PC{0,30}",
        "[ \\u{a0}\\u{2003}\\u{3000}]{0,3}\\PC{0,3}[ \\u{a0}]{0,3}"
    ];
    let mut accepted = 0;
    for raw in samples(strategy) {
        if let Ok(name) = Name::parse("display_name", &raw) {
            accepted += 1;
            assert!(
                db_accepts(&pool, NAME_CHECK, name.as_str()).await,
                "DB rejects {name:?} (from {raw:?})"
            );
        }
    }
    assert!(
        accepted > SAMPLES / 3,
        "only {accepted} samples accepted: the generator proves little"
    );
}
