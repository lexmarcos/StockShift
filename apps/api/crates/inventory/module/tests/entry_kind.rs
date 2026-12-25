//! stock_entries.kind (migration 0031): exactly the kinds of
//! `inventory_domain::EntryKind`, a purchase when nothing is said, never
//! changed, and existing entries become purchases. Run as the app role.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use inventory_domain::EntryKind;
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

/// Last migration without `stock_entries.kind`.
const BEFORE_KIND: i64 = 30;

/// An entry's columns with `kind` left out or as given (an SQL literal).
fn entry_sql(store: Uuid, kind: Option<&str>) -> String {
    let (column, value) = kind.map_or((String::new(), String::new()), |kind| {
        (", kind".to_owned(), format!(", {kind}"))
    });
    format!(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key{column})
         VALUES (uuidv7(), current_tenant_id(), '{store}', uuidv7(){value})"
    )
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_column_takes_exactly_the_domains_kinds(pool: PgPool) {
    let company = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &company, "Natal", &[]).await;
    for raw in ["purchase", "opening", "gift", "Purchase", "", "NULL"] {
        let value = match raw {
            "NULL" => raw.to_owned(),
            _ => format!("'{raw}'"),
        };
        let mut tx = as_actor(&pool, &company, company.owner).await;
        let stored = run(&mut tx, &entry_sql(natal, Some(&value))).await;
        assert_eq!(stored.is_ok(), EntryKind::parse(raw).is_ok(), "{raw:?}");
    }
    let mut tx = as_actor(&pool, &company, company.owner).await;
    run(&mut tx, &entry_sql(natal, None)).await.unwrap();
    assert_eq!(
        count(
            &mut tx,
            "SELECT count(*) FROM stock_entries WHERE kind = 'purchase'"
        )
        .await,
        1,
        "a purchase when nothing is said"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_cannot_change_an_entrys_kind(pool: PgPool) {
    let company = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &company, "Natal", &[]).await;
    let mut tx = as_actor(&pool, &company, company.owner).await;
    run(&mut tx, &entry_sql(natal, Some("'opening'")))
        .await
        .unwrap();
    let error = run(&mut tx, "UPDATE stock_entries SET kind = 'purchase'")
        .await
        .unwrap_err();
    assert_eq!(code_of(&error), "42501", "insufficient privilege: {error}");
}

#[sqlx::test(migrations = false)]
async fn existing_entries_become_purchases(pool: PgPool) {
    let migrator = sqlx::migrate!("../../../migrations");
    migrator.run_to(BEFORE_KIND, &pool).await.unwrap();
    let company = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &company, "Natal", &[]).await;
    let kaiak = variant(&pool, &company, "Kaiak").await;
    let codes = [code(1), code(2)];
    receive(&pool, &company, company.owner, (natal, kaiak), &codes).await;

    migrator.run(&pool).await.unwrap();

    let kinds: Vec<(String,)> = sqlx::query_as("SELECT kind FROM stock_entries")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(kinds, [("purchase".to_owned(),)]);
}
