//! company_settings (migration 0029) as the app role: the column's CHECK
//! takes exactly what `UnitsPerRollLabel` parses, each company reads and
//! writes only its own row, and nobody deletes one.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

mod support;

use identity_domain::UnitsPerRollLabel;
use sqlx::PgPool;
use support::{Company, as_actor, company, sql_state};

const CHECK_VIOLATION: Option<&str> = Some("23514");
/// Both a missing grant and a row the policy refuses.
const INSUFFICIENT_PRIVILEGE: Option<&str> = Some("42501");

async fn write(pool: &PgPool, company: &Company, units: i16) -> Option<String> {
    let mut tx = as_actor(pool, company, company.owner).await;
    let written = sqlx::query(
        "INSERT INTO company_settings (tenant_id, units_per_roll_label)
         VALUES (current_tenant_id(), $1)
         ON CONFLICT (tenant_id) DO UPDATE SET units_per_roll_label = EXCLUDED.units_per_roll_label",
    )
    .bind(units)
    .execute(&mut *tx)
    .await;
    if written.is_err() {
        return sql_state(&written);
    }
    sql_state(&tx.commit().await)
}

async fn visible(pool: &PgPool, company: &Company) -> Vec<i16> {
    let mut tx = as_actor(pool, company, company.owner).await;
    let rows: Vec<(i16,)> = sqlx::query_as("SELECT units_per_roll_label FROM company_settings")
        .fetch_all(&mut *tx)
        .await
        .unwrap();
    rows.into_iter().map(|(units,)| units).collect()
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_check_takes_exactly_what_the_domain_parses(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    for units in [i16::MIN, -1, 0, 1, 2, 3, 4, i16::MAX] {
        let parsed = UnitsPerRollLabel::parse(i64::from(units)).is_ok();
        let stored = write(&pool, &acme, units).await;
        let expected = if parsed { None } else { CHECK_VIOLATION };
        assert_eq!(stored.as_deref(), expected, "{units}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_company_reads_and_writes_only_its_own_row(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "gil@globex.test").await;
    assert_eq!(write(&pool, &acme, 2).await, None);
    assert_eq!(write(&pool, &globex, 1).await, None);

    assert_eq!(visible(&pool, &acme).await, [2]);
    assert_eq!(visible(&pool, &globex).await, [1]);

    let mut tx = as_actor(&pool, &globex, globex.owner).await;
    let into_acme = sqlx::query(
        "INSERT INTO company_settings (tenant_id, units_per_roll_label) VALUES ($1, 2)",
    )
    .bind(acme.tenant)
    .execute(&mut *tx)
    .await;
    assert_eq!(sql_state(&into_acme).as_deref(), INSUFFICIENT_PRIVILEGE);
    drop(tx);

    let mut tx = as_actor(&pool, &globex, globex.owner).await;
    let changed = sqlx::query("UPDATE company_settings SET units_per_roll_label = 1")
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(changed.rows_affected(), 1, "only globex's own row");
    assert_eq!(visible(&pool, &acme).await, [2]);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn nobody_deletes_a_companys_settings(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    assert_eq!(write(&pool, &acme, 2).await, None);
    let mut tx = as_actor(&pool, &acme, acme.owner).await;

    let deleted = sqlx::query("DELETE FROM company_settings")
        .execute(&mut *tx)
        .await;

    assert_eq!(sql_state(&deleted).as_deref(), INSUFFICIENT_PRIVILEGE);
}
