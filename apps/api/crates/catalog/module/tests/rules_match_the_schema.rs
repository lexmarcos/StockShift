//! catalog-domain must be at least as strict as the table CHECKs (a value
//! Rust accepts but Postgres rejects would surface as a 500), and the GTIN
//! rule must agree exactly with its SQL mirror. Generated inputs are run
//! through the real functions the CHECKs use (migration 0010).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use catalog_domain::{CatalogName, Description, Gtin, ProductName, VariantLabel};
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sqlx::PgPool;

const SAMPLES: usize = 2_000;

fn samples(strategy: impl Strategy<Value = String>) -> Vec<String> {
    let mut runner = TestRunner::deterministic();
    (0..SAMPLES)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

fn text_strategy() -> impl Strategy<Value = String> {
    proptest::prop_oneof![
        "\\PC{0,70}",
        "[ \\t\\n\\u{a0}\\u{3000}]{0,2}[a-zA-Zçãé0-9 ]{0,62}[ \\n\\u{2003}]{0,2}",
        "[a-z\\x00-\\x1f\\x7f\\u{85}]{1,8}",
    ]
}

async fn text_ok(pool: &PgPool, value: &str, max: i32, multiline: bool) -> bool {
    let (ok,): (bool,) = sqlx::query_as("SELECT catalog_text_ok($1, $2, $3)")
        .bind(value)
        .bind(max)
        .bind(multiline)
        .fetch_one(pool)
        .await
        .unwrap();
    ok
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_text_rust_accepts_passes_the_db_check(pool: PgPool) {
    let mut accepted = 0;
    for raw in samples(text_strategy()) {
        let checks: [(Option<String>, i32, bool); 4] = [
            (
                ProductName::parse(&raw).ok().map(|v| v.as_str().to_owned()),
                120,
                false,
            ),
            (
                CatalogName::parse("name", &raw)
                    .ok()
                    .map(|v| v.as_str().to_owned()),
                60,
                false,
            ),
            (
                VariantLabel::parse_optional(Some(&raw))
                    .ok()
                    .flatten()
                    .map(|v| v.as_str().to_owned()),
                60,
                false,
            ),
            (
                Description::parse_optional(Some(&raw))
                    .ok()
                    .flatten()
                    .map(|v| v.as_str().to_owned()),
                2000,
                true,
            ),
        ];
        for (value, max, multiline) in checks {
            let Some(value) = value else { continue };
            accepted += 1;
            assert!(
                text_ok(&pool, &value, max, multiline).await,
                "DB rejects {value:?} (from {raw:?})"
            );
        }
    }
    assert!(
        accepted > SAMPLES,
        "only {accepted} accepted: the generator proves little"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_agree_on_every_barcode(pool: PgPool) {
    let strategy =
        proptest::prop_oneof!["[0-9]{8}", "[0-9]{12,14}", "[0-9]{0,15}", "[0-9a ]{8,13}"];
    let mut valid = 0;
    for raw in samples(strategy) {
        let (db,): (bool,) = sqlx::query_as("SELECT catalog_gtin_is_valid($1)")
            .bind(&raw)
            .fetch_one(&pool)
            .await
            .unwrap();
        // The DB sees what Rust stores: the trimmed code. Untrimmed input
        // is Rust-only leniency, so compare on exact digit strings.
        let parsed = Gtin::parse(&raw).ok().filter(|code| code.as_str() == raw);
        valid += usize::from(parsed.is_some());
        assert_eq!(parsed.is_some(), db, "{raw:?}");
        if let Some(code) = parsed {
            let (padded,): (String,) = sqlx::query_as("SELECT lpad($1, 14, '0')")
                .bind(code.as_str())
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(code.gtin14(), padded, "GTIN-14 key of {raw:?}");
        }
    }
    assert!(
        valid > SAMPLES / 20,
        "only {valid} valid codes: the generator proves little"
    );
}
