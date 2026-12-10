//! `sales.create`, `sales.cancel` and `costs.view` (migration 0019):
//! companies that existed before the migration get the same default grants
//! as companies created after it (manager: all three; seller: sales.create;
//! stock operator: costs.view).

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
/// Last migration before the sales permissions existed.
const BEFORE_SALES: i64 = 18;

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

/// (system_key, sales permissions held, sorted) for every default role.
async fn sales_grants(pool: &PgPool, tenant: Uuid) -> Vec<(String, Vec<String>)> {
    sqlx::query_as(
        "SELECT r.system_key, ARRAY(SELECT rp.permission FROM role_permissions rp
                 WHERE rp.role_id = r.id
                   AND rp.permission IN ('sales.create', 'sales.cancel', 'costs.view')
                 ORDER BY rp.permission)
         FROM roles r WHERE r.tenant_id = $1 AND r.system_key IS NOT NULL
         ORDER BY r.system_key",
    )
    .bind(tenant)
    .fetch_all(pool)
    .await
    .unwrap()
}

fn expected() -> Vec<(String, Vec<String>)> {
    let grants: [(&str, &[&str]); 4] = [
        ("manager", &["costs.view", "sales.cancel", "sales.create"]),
        ("owner", &[]), // implicit: the owner holds every permission without rows
        ("seller", &["sales.create"]),
        ("stock_operator", &["costs.view"]),
    ];
    grants
        .iter()
        .map(|(key, held)| {
            (
                key.to_string(),
                held.iter().map(|p| p.to_string()).collect(),
            )
        })
        .collect()
}

#[sqlx::test(migrations = false)]
async fn existing_and_new_companies_get_the_same_default_grants(pool: PgPool) {
    let migrator = sqlx::migrate!("../../migrations");
    migrator.run_to(BEFORE_SALES, &pool).await.unwrap();
    let existing = signup_company(&pool, "old@acme.test").await;
    let before = sales_grants(&pool, existing).await;
    assert!(before.iter().all(|(_, held)| held.is_empty()), "{before:?}");

    migrator.run(&pool).await.unwrap();
    let created = signup_company(&pool, "new@acme.test").await;

    assert_eq!(sales_grants(&pool, existing).await, expected());
    assert_eq!(sales_grants(&pool, created).await, expected());
}
