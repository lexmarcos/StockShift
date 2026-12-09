//! inventory-domain agrees with the database: the unit code check exactly
//! (Rust and `inventory_unit_code_is_valid` accept the same bare codes),
//! the text and date rules at least as strictly (a value Rust accepts never
//! fails a CHECK), and "today" flips at midnight in America/Fortaleza.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use inventory_domain::{
    CODE_ALPHABET, MAX_LOT_CODE_CHARS, RawEntryItem, UnitCode, parse_entry_items, parse_expiry,
    parse_note,
};
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sqlx::PgPool;
use time::{Date, Month, OffsetDateTime};
use uuid::Uuid;

const SAMPLES: usize = 2_000;

fn samples(strategy: impl Strategy<Value = String>) -> Vec<String> {
    let mut runner = TestRunner::deterministic();
    (0..SAMPLES)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

async fn sql_bool(pool: &PgPool, sql: &'static str, value: &str) -> bool {
    let (ok,): (bool,) = sqlx::query_as(sql)
        .bind(value)
        .fetch_one(pool)
        .await
        .unwrap();
    ok
}

/// Valid codes, and valid codes with one symbol replaced by any character.
fn near_valid_codes() -> impl Strategy<Value = String> {
    let valid = proptest::collection::vec(proptest::num::u8::ANY, 16)
        .prop_filter_map("too few usable bytes", |bytes| {
            UnitCode::from_entropy(&bytes)
        })
        .prop_map(|code| code.as_str().to_owned());
    (valid, 0usize..10, proptest::char::any()).prop_map(|(code, position, replacement)| {
        code.chars()
            .enumerate()
            .map(|(i, c)| if i == position { replacement } else { c })
            .collect()
    })
}

/// Candidates: valid codes (positions 7..9 leave them intact), one-symbol
/// typos, alphabet strings of lengths near 7, look-alikes, lower case, junk.
#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_accept_the_same_unit_codes(pool: PgPool) {
    let symbols: &'static str = format!("[{CODE_ALPHABET}]{{6,8}}").leak();
    let strategy = proptest::prop_oneof![
        near_valid_codes().boxed(),
        symbols.boxed(),
        "[0-9A-Za-z]{7}".boxed(),
        "\\PC{0,9}".boxed(),
    ];
    let mut valid = 0;
    for raw in samples(strategy) {
        if raw.contains('\0') {
            continue; // Postgres text can't hold NUL; Rust refuses it as malformed
        }
        // Bare and canonical: the column stores codes as parse returns them.
        let rust = UnitCode::parse(&raw).is_ok_and(|code| code.as_str() == raw);
        let sql = sql_bool(&pool, "SELECT inventory_unit_code_is_valid($1)", &raw).await;
        assert_eq!(rust, sql, "{raw:?}");
        valid += usize::from(sql);
    }
    assert!(
        valid > 100,
        "only {valid} valid samples: the generator misses the interesting case"
    );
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
async fn every_note_and_lot_code_rust_accepts_passes_the_db_check(pool: PgPool) {
    let strategy = proptest::prop_oneof![
        "\\PC{0,70}",
        "[ \\t\\n\\u{a0}]{0,2}[a-zA-Zçã0-9 \\n]{0,520}[ \\n]{0,2}",
        "[a-z\\x00-\\x1f\\x7f\\u{85}]{1,8}",
    ];
    let max_lot = i32::try_from(MAX_LOT_CODE_CHARS).unwrap();
    for raw in samples(strategy) {
        if let Some(note) = parse_note(Some(&raw)).unwrap_or(None) {
            assert!(
                text_ok(&pool, note.as_str(), 500, true).await,
                "note {raw:?}"
            );
        }
        let item = RawEntryItem {
            variant_id: Uuid::nil(),
            lot_code: Some(&raw),
            expires_on: None,
            quantity: 1,
            unit_cost_cents: 0,
        };
        if let Ok(items) = parse_entry_items(&[item]) {
            let Some(code) = items.into_iter().next().and_then(|i| i.lot_code) else {
                continue;
            };
            assert!(
                text_ok(&pool, code.as_str(), max_lot, false).await,
                "lot code {raw:?}"
            );
        }
    }
}

/// The bounds of the lots CHECK: what Rust accepts is inside it.
#[sqlx::test(migrations = "../../../migrations")]
async fn accepted_expiry_dates_fit_the_lots_check(pool: PgPool) {
    for raw in ["1999-12-31", "2000-01-01", "2199-12-31", "2200-01-01"] {
        let (inside,): (bool,) =
            sqlx::query_as("SELECT $1::date BETWEEN DATE '2000-01-01' AND DATE '2199-12-31'")
                .bind(raw)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(parse_expiry(raw).is_ok(), inside, "{raw}");
    }
}

/// Fortaleza is UTC-3: 02:59:59Z is still the previous day there.
#[sqlx::test(migrations = "../../../migrations")]
async fn today_flips_at_midnight_in_fortaleza(pool: PgPool) {
    let at = |h, m, s| -> OffsetDateTime {
        let day = Date::from_calendar_date(2026, Month::December, 10).unwrap();
        day.with_hms(h, m, s).unwrap().assume_utc()
    };
    let cases = [(at(2, 59, 59), "2026-12-09"), (at(3, 0, 0), "2026-12-10")];
    for (instant, expected) in cases {
        let (date,): (String,) = sqlx::query_as("SELECT inventory_local_date($1)::text")
            .bind(instant)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(date, expected, "{instant}");
    }
}
