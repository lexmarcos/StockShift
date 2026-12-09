//! Shared setup for the migration 0010 rule tests: companies created as the
//! superuser, and catalog writes run as `stockshift_app` with
//! `app.tenant_id`/`app.user_id` set, like a TenantTx.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";

pub struct Company {
    pub tenant: Uuid,
    pub owner: Uuid,
}

pub async fn company(pool: &PgPool, email: &str) -> Company {
    let (tenant, owner) = (Uuid::now_v7(), Uuid::now_v7());
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, $3, 'Ana', $4, $5, $6, now() + interval '30 days')",
    )
    .bind(tenant)
    .bind(owner)
    .bind(email)
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(Uuid::now_v7().as_bytes().repeat(2))
    .execute(pool)
    .await
    .unwrap();
    Company { tenant, owner }
}

/// A transaction as the app role acting for `company`'s owner.
pub async fn as_app(pool: &PgPool, company: &Company) -> Transaction<'static, Postgres> {
    as_app_user(pool, company.tenant, Some(company.owner)).await
}

/// Same, with any (or no) acting user.
pub async fn as_app_user(
    pool: &PgPool,
    tenant: Uuid,
    user: Option<Uuid>,
) -> Transaction<'static, Postgres> {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(tenant.to_string())
    .bind(user.map(|u| u.to_string()).unwrap_or_default())
    .execute(&mut *tx)
    .await
    .unwrap();
    tx
}

/// Runs one statement and returns its error, if any.
pub async fn run(tx: &mut Transaction<'static, Postgres>, sql: &str) -> Result<(), sqlx::Error> {
    sqlx::query(sqlx::AssertSqlSafe(sql.to_owned()))
        .execute(&mut **tx)
        .await
        .map(|_| ())
}

/// SQLSTATE of a failed statement or commit.
pub fn code(error: &sqlx::Error) -> String {
    error
        .as_database_error()
        .and_then(|db| db.code().map(|c| c.into_owned()))
        .unwrap_or_else(|| format!("not a database error: {error}"))
}

/// A committed product with one unlabeled variant; returns (product, variant).
pub async fn product(pool: &PgPool, company: &Company, name: &str) -> (Uuid, Uuid) {
    let (product, variant) = (Uuid::now_v7(), Uuid::now_v7());
    let mut tx = as_app(pool, company).await;
    sqlx::query("INSERT INTO products (id, tenant_id, name) VALUES ($1, current_tenant_id(), $2)")
        .bind(product)
        .bind(name)
        .execute(&mut *tx)
        .await
        .unwrap();
    add_variant(&mut tx, product, variant, None).await.unwrap();
    tx.commit().await.unwrap();
    (product, variant)
}

pub async fn add_variant(
    tx: &mut Transaction<'static, Postgres>,
    product: Uuid,
    variant: Uuid,
    label: Option<&str>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO variants (id, tenant_id, product_id, label, sale_price_cents)
         VALUES ($1, current_tenant_id(), $2, $3, 100)",
    )
    .bind(variant)
    .bind(product)
    .bind(label)
    .execute(&mut **tx)
    .await
    .map(|_| ())
}
