//! Shared setup for the migration 0006 rule tests: companies, roles and
//! members built as the superuser, and writes run as `stockshift_app` with
//! `app.tenant_id`/`app.user_id` set, like a TenantTx.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

pub const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
pub const OTHER_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$b3RoZXJzYWx0$b3RoZXJoYXNo";
/// The whole permission catalog (grows with every module: 0009 added
/// catalog.manage, 0012 stock.manage and stores.manage, 0019 costs.view,
/// sales.cancel and sales.create, 0029 settings.manage, 0034 reports.view).
/// `catalog_is_the_permissions_table` fails when a migration adds one and
/// this list doesn't.
pub const CATALOG: [&str; 10] = [
    "catalog.manage",
    "costs.view",
    "reports.view",
    "roles.manage",
    "sales.cancel",
    "sales.create",
    "settings.manage",
    "stock.manage",
    "stores.manage",
    "users.manage",
];

/// The codes the exhaustive tests take every subset of (pairs of subsets:
/// 2^5 × 2^5 = 1,024 cases; the whole catalog would be 65,536). The rules
/// compare permission sets and never name a code, so five codes already
/// give every shape of ⊆ / ⊊ / disjoint between two sets.
pub const SUBSET_BASIS: [&str; 5] = [
    "catalog.manage",
    "roles.manage",
    "stock.manage",
    "stores.manage",
    "users.manage",
];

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

pub async fn system_role(pool: &PgPool, company: &Company, key: &str) -> Uuid {
    let (id,): (Uuid,) =
        sqlx::query_as("SELECT id FROM roles WHERE tenant_id = $1 AND system_key = $2")
            .bind(company.tenant)
            .bind(key)
            .fetch_one(pool)
            .await
            .unwrap();
    id
}

/// A custom role carrying exactly `permissions` (superuser setup).
pub async fn custom_role(pool: &PgPool, company: &Company, permissions: &[&str]) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query("INSERT INTO roles (id, tenant_id, name) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(company.tenant)
        .bind(format!("custom {id}"))
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission)
         SELECT $1, $2, unnest($3::text[])",
    )
    .bind(company.tenant)
    .bind(id)
    .bind(permissions)
    .execute(pool)
    .await
    .unwrap();
    id
}

/// An active user holding `roles` (superuser setup).
pub async fn member(pool: &PgPool, company: &Company, roles: &[Uuid]) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO users (id, tenant_id, email, display_name, password_hash)
         VALUES ($1, $2, $3, 'Member', $4)",
    )
    .bind(id)
    .bind(company.tenant)
    .bind(format!("{id}@acme.test"))
    .bind(FAKE_HASH)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO user_roles (tenant_id, user_id, role_id) SELECT $1, $2, unnest($3::uuid[])",
    )
    .bind(company.tenant)
    .bind(id)
    .bind(roles)
    .execute(pool)
    .await
    .unwrap();
    id
}

/// A transaction as the app sees it when `actor` is logged in.
pub async fn as_actor(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
) -> Transaction<'static, Postgres> {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(company.tenant.to_string())
    .bind(actor.to_string())
    .execute(&mut *tx)
    .await
    .unwrap();
    tx
}

pub fn sql_state<T>(result: &Result<T, sqlx::Error>) -> Option<String> {
    let error = result.as_ref().err()?;
    error
        .as_database_error()?
        .code()
        .map(|code| code.into_owned())
}

/// Runs `sql` (binding `ids` in order) as `actor` and commits: the SQLSTATE
/// of the first failure, statement or deferred check at commit, or None.
pub async fn run_as(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    sql: &'static str,
    ids: &[Uuid],
) -> Option<String> {
    let mut tx = as_actor(pool, company, actor).await;
    let mut query = sqlx::query(sql);
    for id in ids {
        query = query.bind(*id);
    }
    let executed = query.execute(&mut *tx).await;
    if executed.is_err() {
        return sql_state(&executed);
    }
    sql_state(&tx.commit().await)
}

pub async fn assign(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    user: Uuid,
    role: Uuid,
) -> Option<String> {
    let sql =
        "INSERT INTO user_roles (tenant_id, user_id, role_id) VALUES (current_tenant_id(), $1, $2)";
    run_as(pool, company, actor, sql, &[user, role]).await
}

pub async fn unassign(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    user: Uuid,
    role: Uuid,
) -> Option<String> {
    let sql = "DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2";
    run_as(pool, company, actor, sql, &[user, role]).await
}

pub async fn disable(pool: &PgPool, company: &Company, actor: Uuid, user: Uuid) -> Option<String> {
    let sql = "UPDATE users SET status = 'disabled' WHERE id = $1";
    run_as(pool, company, actor, sql, &[user]).await
}

pub const ESCALATION: Option<&str> = Some("SSESC");
pub const LAST_OWNER: Option<&str> = Some("SSOWN");
pub const PROTECTED_ROLE: Option<&str> = Some("SSROL");

/// Runs one write on `target` as `actor` and rolls back; `$2`, when the SQL
/// uses it, is a password hash.
pub async fn write_user(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    sql: &'static str,
    target: Uuid,
) -> Result<sqlx::postgres::PgQueryResult, sqlx::Error> {
    let mut tx = as_actor(pool, company, actor).await;
    let mut query = sqlx::query(sql).bind(target);
    if sql.contains("$2") {
        query = query.bind(OTHER_HASH);
    }
    let result = query.execute(&mut *tx).await;
    tx.rollback().await.unwrap();
    result
}
