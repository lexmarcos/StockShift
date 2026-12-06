//! Guards for the multi-tenancy rules in CLAUDE.md. Each test tries to break one.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::{TenantId, UserId};
use platform::auth::AuthContext;
use platform::db::{Database, TenantTx};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

async fn insert_tenant(pool: &PgPool, name: &str) -> TenantId {
    let id = TenantId::generate();
    sqlx::query("INSERT INTO tenants (id, name) VALUES ($1, $2)")
        .bind(id.as_uuid())
        .bind(name)
        .execute(pool)
        .await
        .unwrap();
    id
}

fn auth_for(tenant_id: TenantId) -> AuthContext {
    AuthContext::for_tests(tenant_id, UserId::generate())
}

#[sqlx::test(migrations = "../../migrations")]
async fn tenant_tx_only_sees_its_own_tenant(pool: PgPool) {
    let acme = insert_tenant(&pool, "Acme").await;
    insert_tenant(&pool, "Globex").await;
    let db = Database::from_pool(pool);

    let mut tx = TenantTx::begin(&db, &auth_for(acme)).await.unwrap();
    let visible: Vec<(uuid::Uuid,)> = sqlx::query_as("SELECT id FROM tenants")
        .fetch_all(tx.conn())
        .await
        .unwrap();

    assert_eq!(visible, vec![(acme.as_uuid(),)]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn tenant_tx_cannot_write_tenants(pool: PgPool) {
    let acme = insert_tenant(&pool, "Acme").await;
    let db = Database::from_pool(pool);

    let mut tx = TenantTx::begin(&db, &auth_for(acme)).await.unwrap();
    let update = sqlx::query("UPDATE tenants SET name = 'Hacked'")
        .execute(tx.conn())
        .await;

    assert!(update.is_err(), "app role must not have UPDATE on tenants");
}

// One-connection pool: the follow-up query must run on the very connection
// the transaction used, otherwise a leak would go unnoticed.
#[sqlx::test(migrations = "../../migrations")]
async fn tenant_setting_and_role_do_not_leak_after_commit(
    pool_options: PgPoolOptions,
    connect_options: PgConnectOptions,
) {
    let pool = pool_options
        .max_connections(1)
        .connect_with(connect_options)
        .await
        .unwrap();
    let acme = insert_tenant(&pool, "Acme").await;
    let login_role: (String,) = sqlx::query_as("SELECT current_user::text")
        .fetch_one(&pool)
        .await
        .unwrap();
    let db = Database::from_pool(pool.clone());

    TenantTx::begin(&db, &auth_for(acme))
        .await
        .unwrap()
        .commit()
        .await
        .unwrap();
    let after: (Option<uuid::Uuid>, String) =
        sqlx::query_as("SELECT current_tenant_id(), current_user::text")
            .fetch_one(&pool)
            .await
            .unwrap();

    assert_eq!(after, (None, login_role.0));
}

#[sqlx::test(migrations = "../../migrations")]
async fn every_table_has_rls_enabled_and_forced(pool: PgPool) {
    let missing = Database::from_pool(pool)
        .tables_missing_rls()
        .await
        .unwrap();

    assert!(
        missing.is_empty(),
        "tables without RLS enabled + forced: {missing:?}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn rls_audit_detects_unprotected_table(pool: PgPool) {
    sqlx::query("CREATE TABLE leaky (tenant_id uuid)")
        .execute(&pool)
        .await
        .unwrap();

    let missing = Database::from_pool(pool)
        .tables_missing_rls()
        .await
        .unwrap();

    assert_eq!(missing, vec!["leaky".to_owned()]);
}
