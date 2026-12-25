//! Guards for the pre-tenant auth functions (migration 0002). Every call runs
//! as `stockshift_app` (SET LOCAL ROLE): the compose login is a superuser,
//! which would bypass RLS and privileges and make these tests vacuous.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "integration test: a failed setup must fail the test"
)]

use platform::db::Database;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

/// Shape-valid argon2id hash; the DB only checks the `$argon2id$` prefix.
const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";

struct Company {
    tenant_id: Uuid,
    owner_id: Uuid,
    owner_token: Vec<u8>,
}

async fn as_app(pool: &PgPool) -> Transaction<'static, Postgres> {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    tx
}

fn token(seed: u8) -> Vec<u8> {
    vec![seed; 32]
}

async fn try_signup(pool: &PgPool, email: &str, seed: u8) -> Result<Company, sqlx::Error> {
    let company = Company {
        tenant_id: Uuid::now_v7(),
        owner_id: Uuid::now_v7(),
        owner_token: token(seed),
    };
    let mut tx = as_app(pool).await;
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, $3, 'Ana', $4, $5, $6, now() + interval '30 days')",
    )
    .bind(company.tenant_id)
    .bind(company.owner_id)
    .bind(email)
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(&company.owner_token)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(company)
}

async fn signup(pool: &PgPool, email: &str, seed: u8) -> Company {
    try_signup(pool, email, seed).await.unwrap()
}

/// (user_id, tenant_id, permissions) for a token, as the app sees it.
async fn resolve(pool: &PgPool, token_hash: &[u8]) -> Option<(Uuid, Uuid, Vec<String>)> {
    let mut tx = as_app(pool).await;
    sqlx::query_as("SELECT user_id, tenant_id, permissions FROM auth_resolve_session($1)")
        .bind(token_hash)
        .fetch_optional(&mut *tx)
        .await
        .unwrap()
}

fn sql_state(error: &sqlx::Error) -> Option<String> {
    error
        .as_database_error()
        .and_then(|db| db.code())
        .map(|code| code.into_owned())
}

/// Adds a user holding the given default role, with a live session (superuser setup).
async fn add_member(pool: &PgPool, company: &Company, system_key: &str, seed: u8) -> Uuid {
    let user_id = Uuid::now_v7();
    let email = format!("member{seed}@acme.test");
    sqlx::query(
        "INSERT INTO users (id, tenant_id, email, display_name, password_hash)
         VALUES ($1, $2, $3, 'Member', $4)",
    )
    .bind(user_id)
    .bind(company.tenant_id)
    .bind(email)
    .bind(FAKE_HASH)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO user_roles (tenant_id, user_id, role_id)
         SELECT $1, $2, id FROM roles WHERE tenant_id = $1 AND system_key = $3",
    )
    .bind(company.tenant_id)
    .bind(user_id)
    .bind(system_key)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '1 day')",
    )
    .bind(Uuid::now_v7())
    .bind(company.tenant_id)
    .bind(user_id)
    .bind(token(seed))
    .execute(pool)
    .await
    .unwrap();
    user_id
}

#[sqlx::test(migrations = "../../migrations")]
async fn signup_creates_company_default_roles_owner_and_session(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;

    let roles: Vec<(String,)> =
        sqlx::query_as("SELECT system_key FROM roles WHERE tenant_id = $1 ORDER BY 1")
            .bind(company.tenant_id)
            .fetch_all(&pool)
            .await
            .unwrap();
    let keys: Vec<String> = roles.into_iter().map(|(key,)| key).collect();
    assert_eq!(keys, ["manager", "owner", "seller", "stock_operator"]);

    let resolved = resolve(&pool, &company.owner_token).await;
    assert_eq!(
        resolved.map(|(user, tenant, _)| (user, tenant)),
        Some((company.owner_id, company.tenant_id))
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn signup_rejects_an_email_already_used_in_any_case(pool: PgPool) {
    signup(&pool, "ana@acme.test", 1).await;

    let duplicate = try_signup(&pool, "  ANA@Acme.TEST ", 2).await;

    assert_eq!(
        duplicate.err().as_ref().and_then(sql_state).as_deref(),
        Some("23505")
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn app_role_cannot_touch_identity_secrets_directly(pool: PgPool) {
    signup(&pool, "ana@acme.test", 1).await;

    // users is readable since migration 0003, except password_hash. Since
    // 0006 the app manages users and roles of its own company (RLS), so
    // display_name/status/password writes and the role tables are allowed;
    // the hash stays write-only, and identity, sessions and system roles
    // stay out of reach.
    let forbidden = [
        "SELECT password_hash FROM users",
        "SELECT count(*) FROM users WHERE password_hash LIKE '$argon2id$%'",
        "UPDATE users SET email = 'x@acme.test'",
        "UPDATE users SET tenant_id = tenant_id",
        "DELETE FROM users",
        "SELECT count(*) FROM sessions",
        "UPDATE sessions SET revoked_at = now()",
        "SELECT count(*) FROM login_attempts",
        "UPDATE roles SET system_key = NULL",
        "INSERT INTO roles (id, tenant_id, name, system_key) VALUES (gen_random_uuid(), gen_random_uuid(), 'x', 'owner')",
    ];
    for sql in forbidden {
        let mut tx = as_app(&pool).await;
        let denied = sqlx::query(sql).execute(&mut *tx).await;
        assert_eq!(
            denied.err().as_ref().and_then(sql_state).as_deref(),
            Some("42501"),
            "app role must not run: {sql}"
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn find_login_normalizes_the_email(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;

    let mut tx = as_app(&pool).await;
    let found: Option<(Uuid, String)> =
        sqlx::query_as("SELECT user_id, status FROM auth_find_login('  Ana@ACME.test ')")
            .fetch_optional(&mut *tx)
            .await
            .unwrap();

    assert_eq!(found, Some((company.owner_id, "active".to_owned())));
}

#[sqlx::test(migrations = "../../migrations")]
async fn owner_holds_every_permission_in_the_catalog(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;

    let (_, _, permissions) = resolve(&pool, &company.owner_token).await.unwrap();

    assert_eq!(
        permissions,
        [
            "catalog.manage",
            "costs.view",
            "reports.view",
            "roles.manage",
            "sales.cancel",
            "sales.create",
            "settings.manage",
            "stock.manage",
            "stores.manage",
            "users.manage"
        ]
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn members_get_only_their_roles_permissions(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;
    add_member(&pool, &company, "manager", 2).await;
    add_member(&pool, &company, "seller", 3).await;

    let manager = resolve(&pool, &token(2)).await.unwrap().2;
    let seller = resolve(&pool, &token(3)).await.unwrap().2;

    // catalog.manage: default manager grant since migration 0009;
    // stock.manage and stores.manage since 0012; costs.view, sales.cancel
    // and sales.create since 0019, when the seller got sales.create;
    // settings.manage since 0029; reports.view since 0034.
    assert_eq!(
        manager,
        [
            "catalog.manage",
            "costs.view",
            "reports.view",
            "sales.cancel",
            "sales.create",
            "settings.manage",
            "stock.manage",
            "stores.manage",
            "users.manage"
        ]
    );
    assert_eq!(seller, ["sales.create"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn dead_sessions_do_not_resolve(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;
    let kills = [
        "UPDATE sessions SET revoked_at = now()",
        "UPDATE sessions SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day'",
        "UPDATE sessions SET last_seen_at = now() - interval '8 days'",
        "UPDATE users SET status = 'disabled'",
    ];
    for kill in kills {
        // Superuser applies the kill, then the same tx drops to the app role.
        let mut tx = pool.begin().await.unwrap();
        sqlx::query(kill).execute(&mut *tx).await.unwrap();
        sqlx::query("SET LOCAL ROLE stockshift_app")
            .execute(&mut *tx)
            .await
            .unwrap();
        let alive: Option<(Uuid,)> = sqlx::query_as("SELECT user_id FROM auth_resolve_session($1)")
            .bind(&company.owner_token)
            .fetch_optional(&mut *tx)
            .await
            .unwrap();
        assert_eq!(alive, None, "session must be dead after: {kill}");
        tx.rollback().await.unwrap();
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn revoke_kills_the_session(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;

    let mut tx = as_app(&pool).await;
    sqlx::query("SELECT auth_revoke_session($1)")
        .bind(&company.owner_token)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    assert_eq!(resolve(&pool, &company.owner_token).await, None);
}

#[sqlx::test(migrations = "../../migrations")]
async fn create_session_refuses_a_disabled_user(pool: PgPool) {
    let company = signup(&pool, "ana@acme.test", 1).await;
    // Not the last owner: migration 0006 refuses to disable that one.
    add_member(&pool, &company, "owner", 2).await;
    sqlx::query("UPDATE users SET status = 'disabled' WHERE id = $1")
        .bind(company.owner_id)
        .execute(&pool)
        .await
        .unwrap();

    let mut tx = as_app(&pool).await;
    let opened =
        sqlx::query("SELECT auth_create_session($1, $2, $3, now() + interval '1 day', $4)")
            .bind(Uuid::now_v7())
            .bind(company.owner_id)
            .bind(token(9))
            .bind(FAKE_HASH)
            .execute(&mut *tx)
            .await;

    assert_eq!(
        opened.err().as_ref().and_then(sql_state).as_deref(),
        Some("P0002")
    );
}

/// 0007 changed the signature to take the verified hash; the old one must
/// be gone, or the app could still open a session without that check.
#[sqlx::test(migrations = "../../migrations")]
async fn create_session_has_only_the_hash_checking_signature(pool: PgPool) {
    let signatures: Vec<(String,)> = sqlx::query_as(
        "SELECT pg_get_function_identity_arguments(oid) FROM pg_proc
         WHERE proname = 'auth_create_session'",
    )
    .fetch_all(&pool)
    .await
    .unwrap();

    assert_eq!(signatures.len(), 1, "{signatures:?}");
    assert!(
        signatures[0].0.ends_with("p_verified_hash text"),
        "{signatures:?}"
    );
}

async fn record_attempt(pool: &PgPool, email: &str, ip: &str, succeeded: bool) {
    let mut tx = as_app(pool).await;
    sqlx::query("SELECT auth_record_login_attempt($1, $2::inet, $3)")
        .bind(email)
        .bind(ip)
        .bind(succeeded)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn login_failures_reset_per_email_on_success_but_not_per_ip(pool: PgPool) {
    for _ in 0..3 {
        record_attempt(&pool, "ana@acme.test", "10.0.0.1", false).await;
    }
    record_attempt(&pool, "ANA@acme.test", "10.0.0.1", true).await;
    record_attempt(&pool, "ana@acme.test", "10.0.0.1", false).await;

    let mut tx = as_app(&pool).await;
    let failures: (i32, i32) = sqlx::query_as(
        "SELECT * FROM auth_login_failures('ana@acme.test', '10.0.0.1', now() - interval '15 minutes')",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();

    assert_eq!(failures, (1, 4));
}

#[sqlx::test(migrations = "../../migrations")]
async fn role_cannot_be_assigned_across_companies(pool: PgPool) {
    let acme = signup(&pool, "ana@acme.test", 1).await;
    let globex = signup(&pool, "bia@globex.test", 2).await;

    let crossed = sqlx::query(
        "INSERT INTO user_roles (tenant_id, user_id, role_id)
         SELECT $1, $2, id FROM roles WHERE tenant_id = $3 AND system_key = 'manager'",
    )
    .bind(acme.tenant_id)
    .bind(acme.owner_id)
    .bind(globex.tenant_id)
    .execute(&pool)
    .await;

    assert_eq!(
        crossed.err().as_ref().and_then(sql_state).as_deref(),
        Some("23503")
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn security_definer_functions_follow_the_rules(pool: PgPool) {
    let violations = Database::from_pool(pool)
        .security_definer_violations()
        .await
        .unwrap();

    assert!(
        violations.is_empty(),
        "unsafe SECURITY DEFINER functions: {violations:?}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn definer_audit_detects_an_unsafe_function(pool: PgPool) {
    sqlx::query("CREATE FUNCTION leaky() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'")
        .execute(&pool)
        .await
        .unwrap();

    let violations = Database::from_pool(pool)
        .security_definer_violations()
        .await
        .unwrap();

    assert_eq!(violations.len(), 1, "{violations:?}");
    let problem = violations.first().unwrap();
    assert!(problem.starts_with("leaky: owner is "), "{problem}");
    assert!(problem.contains("search_path not pinned") && problem.contains("PUBLIC can execute"));
}

#[sqlx::test(migrations = "../../migrations")]
async fn roles_have_the_expected_powers(pool: PgPool) {
    let flags: Vec<(String, bool, bool)> = sqlx::query_as(
        "SELECT rolname::text, rolcanlogin, rolbypassrls FROM pg_roles
         WHERE rolname IN ('stockshift_app', 'stockshift_auth') ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .unwrap();

    assert_eq!(
        flags,
        [
            ("stockshift_app".to_owned(), false, false),
            ("stockshift_auth".to_owned(), false, true),
        ]
    );
}

/// Since migration 0003 the app role can read `users`, so the RLS policy is
/// the only thing keeping one company from seeing another's people.
#[sqlx::test(migrations = "../../migrations")]
async fn app_role_sees_only_its_own_tenants_users(pool: PgPool) {
    let acme = signup(&pool, "ana@acme.test", 1).await;
    signup(&pool, "bia@other.test", 2).await;
    let db = Database::from_pool(pool.clone());
    let context = platform::auth::AuthContext::for_tests(
        kernel::TenantId::from_uuid(acme.tenant_id),
        kernel::UserId::from_uuid(acme.owner_id),
    );

    let mut tx = platform::db::TenantTx::begin(&db, &context).await.unwrap();
    let visible: Vec<(String,)> = sqlx::query_as("SELECT email FROM users ORDER BY email")
        .fetch_all(tx.conn())
        .await
        .unwrap();
    assert_eq!(visible, [("ana@acme.test".to_owned(),)]);

    let mut no_tenant = as_app(&pool).await;
    let (count,): (i64,) = sqlx::query_as("SELECT count(*) FROM users")
        .fetch_one(&mut *no_tenant)
        .await
        .unwrap();
    assert_eq!(
        count, 0,
        "without app.tenant_id the app role must see no users"
    );
}
