//! `NoTenantTx`: housekeeping transactions run as the app role with no
//! tenant, so RLS hides every company's rows from them.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use platform::db::{Database, NoTenantTx};
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test(migrations = "../../migrations")]
async fn a_no_tenant_transaction_is_the_app_role_and_sees_no_company(pool: PgPool) {
    sqlx::query("INSERT INTO tenants (id, name) VALUES ($1, 'Acme')")
        .bind(Uuid::now_v7())
        .execute(&pool)
        .await
        .unwrap();
    let mut tx = NoTenantTx::begin(&Database::from_pool(pool)).await.unwrap();

    let (role, tenants): (String, i64) =
        sqlx::query_as("SELECT current_user::text, (SELECT count(*) FROM tenants)")
            .fetch_one(tx.conn())
            .await
            .unwrap();
    tx.commit().await.unwrap();

    assert_eq!((role.as_str(), tenants), ("stockshift_app", 0));
}
