//! `catalog.manage` (migration 0009): companies that existed before the
//! migration get it on their manager and stock operator roles, exactly like
//! companies created after it.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
/// Last migration before catalog.manage existed.
const BEFORE_CATALOG: i64 = 8;

async fn signup_company(pool: &PgPool, email: &str) -> Uuid {
    let tenant = Uuid::now_v7();
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, $3, 'Ana', $4, $5, $6, now() + interval '30 days')",
    )
    .bind(tenant)
    .bind(Uuid::now_v7())
    .bind(email)
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(Uuid::now_v7().as_bytes().repeat(2))
    .execute(pool)
    .await
    .unwrap();
    tenant
}

/// (system_key, has catalog.manage) for every default role of `tenant`.
async fn catalog_grants(pool: &PgPool, tenant: Uuid) -> Vec<(String, bool)> {
    sqlx::query_as(
        "SELECT r.system_key, EXISTS (SELECT 1 FROM role_permissions rp
                 WHERE rp.role_id = r.id AND rp.permission = 'catalog.manage')
         FROM roles r WHERE r.tenant_id = $1 AND r.system_key IS NOT NULL
         ORDER BY r.system_key",
    )
    .bind(tenant)
    .fetch_all(pool)
    .await
    .unwrap()
}

fn expected() -> Vec<(String, bool)> {
    [
        ("manager", true),
        ("owner", false), // implicit: the owner holds every permission without rows
        ("seller", false),
        ("stock_operator", true),
    ]
    .map(|(key, held)| (key.to_owned(), held))
    .to_vec()
}

#[sqlx::test(migrations = false)]
async fn existing_and_new_companies_get_the_same_default_grants(pool: PgPool) {
    let migrator = sqlx::migrate!("../../migrations");
    migrator.run_to(BEFORE_CATALOG, &pool).await.unwrap();
    let existing = signup_company(&pool, "old@acme.test").await;
    assert!(catalog_grants(&pool, existing).await.iter().all(|g| !g.1));

    migrator.run(&pool).await.unwrap();
    let created = signup_company(&pool, "new@acme.test").await;

    assert_eq!(catalog_grants(&pool, existing).await, expected());
    assert_eq!(catalog_grants(&pool, created).await, expected());
}
