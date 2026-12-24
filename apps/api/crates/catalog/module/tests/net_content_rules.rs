//! Migration 0030: a variant's net content is 1..1 000 000 tenths of 'g' or
//! 'ml', both set or both null. The CHECKs agree exactly with
//! `catalog_domain::VariantNetContent::from_stored` (the one rule the API
//! reads rows back with), for direct SQL as the app role on both write
//! paths the app has (INSERT and UPDATE grants).

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use catalog_domain::VariantNetContent;
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::{as_app, code, company, product};

const CHECK_VIOLATION: &str = "23514";

fn tenths_tried() -> [Option<i32>; 10] {
    [
        None,
        Some(i32::MIN),
        Some(-1),
        Some(0),
        Some(1),
        Some(35),
        Some(999_999),
        Some(1_000_000),
        Some(1_000_001),
        Some(i32::MAX),
    ]
}

fn units_tried() -> [Option<&'static str>; 8] {
    [
        None,
        Some("g"),
        Some("ml"),
        Some("G"),
        Some("ML"),
        Some("kg"),
        Some(""),
        Some(" g"),
    ]
}

/// The pairs the domain accepts, and every pair tried.
fn cases() -> Vec<(Option<i32>, Option<&'static str>, bool)> {
    let mut cases = Vec::new();
    for tenths in tenths_tried() {
        for unit in units_tried() {
            let accepted = VariantNetContent::from_stored(tenths, unit).is_ok();
            cases.push((tenths, unit, accepted));
        }
    }
    cases
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_checks_accept_exactly_what_the_domain_reads_back(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (product_id, variant) = product(&pool, &acme, "Kaiak").await;
    let mut accepted = 0;
    for (tenths, unit, domain_ok) in cases() {
        let update =
            "UPDATE variants SET net_content_tenths = $2, net_content_unit = $3 WHERE id = $1";
        let insert = "INSERT INTO variants (id, tenant_id, product_id, label,
                                            net_content_tenths, net_content_unit, sale_price_cents)
                      VALUES ($1, current_tenant_id(), $4, 'Outro', $2, $3, 100)";
        for (sql, id) in [(update, variant), (insert, Uuid::now_v7())] {
            let mut tx = as_app(&pool, &acme).await;
            let result = sqlx::query(sql)
                .bind(id)
                .bind(tenths)
                .bind(unit)
                .bind(product_id)
                .execute(&mut *tx)
                .await;
            assert_eq!(result.is_ok(), domain_ok, "{tenths:?} {unit:?}: {result:?}");
            match result {
                Ok(_) => accepted += 1,
                Err(error) => assert_eq!(code(&error), CHECK_VIOLATION, "{tenths:?} {unit:?}"),
            }
        }
    }
    // None/None plus 4 amounts × 2 units, on both paths.
    assert_eq!(accepted, 2 * (1 + 4 * 2));
}

/// Each CHECK alone: the constraint named in the error is the one broken.
#[sqlx::test(migrations = "../../../migrations")]
async fn each_rule_has_its_own_named_check(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (_, variant) = product(&pool, &acme, "Kaiak").await;
    let attempts = [
        (Some(0), Some("g"), "variants_net_content_tenths_check"),
        (
            Some(1_000_001),
            Some("ml"),
            "variants_net_content_tenths_check",
        ),
        (Some(35), Some("kg"), "variants_net_content_unit_check"),
        (Some(35), None, "variants_net_content_both_or_neither_check"),
        (
            None,
            Some("ml"),
            "variants_net_content_both_or_neither_check",
        ),
    ];
    for (tenths, unit, constraint) in attempts {
        let mut tx = as_app(&pool, &acme).await;
        let error = sqlx::query(
            "UPDATE variants SET net_content_tenths = $2, net_content_unit = $3 WHERE id = $1",
        )
        .bind(variant)
        .bind(tenths)
        .bind(unit)
        .execute(&mut *tx)
        .await
        .unwrap_err();
        let db = error.as_database_error().unwrap();
        assert_eq!(db.constraint(), Some(constraint), "{tenths:?} {unit:?}");
    }
}

/// The old column is gone, not kept as an alias.
#[sqlx::test(migrations = "../../../migrations")]
async fn weight_grams_no_longer_exists(pool: PgPool) {
    let (count,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM information_schema.columns
         WHERE table_name = 'variants' AND column_name = 'weight_grams'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 0);
}
