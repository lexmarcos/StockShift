//! The user/role management rules of migration 0006, at the database. Each
//! test acts as `stockshift_app` with `app.tenant_id`/`app.user_id` set, like
//! a TenantTx: the compose login is a superuser and would bypass RLS and
//! privileges. Setup runs as the superuser (the triggers' escalation checks
//! skip it, so setup can build any state).

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
const OTHER_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$b3RoZXJzYWx0$b3RoZXJoYXNo";
const CATALOG: [&str; 2] = ["roles.manage", "users.manage"];

struct Company {
    tenant: Uuid,
    owner: Uuid,
}

async fn company(pool: &PgPool, email: &str) -> Company {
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

async fn system_role(pool: &PgPool, company: &Company, key: &str) -> Uuid {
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
async fn custom_role(pool: &PgPool, company: &Company, permissions: &[&str]) -> Uuid {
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
async fn member(pool: &PgPool, company: &Company, roles: &[Uuid]) -> Uuid {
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
async fn as_actor(pool: &PgPool, company: &Company, actor: Uuid) -> Transaction<'static, Postgres> {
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

fn sql_state<T>(result: &Result<T, sqlx::Error>) -> Option<String> {
    let error = result.as_ref().err()?;
    error
        .as_database_error()?
        .code()
        .map(|code| code.into_owned())
}

/// Runs `sql` (binding `ids` in order) as `actor` and commits: the SQLSTATE
/// of the first failure, statement or deferred check at commit, or None.
async fn run_as(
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

async fn assign(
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

async fn unassign(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    user: Uuid,
    role: Uuid,
) -> Option<String> {
    let sql = "DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2";
    run_as(pool, company, actor, sql, &[user, role]).await
}

async fn disable(pool: &PgPool, company: &Company, actor: Uuid, user: Uuid) -> Option<String> {
    let sql = "UPDATE users SET status = 'disabled' WHERE id = $1";
    run_as(pool, company, actor, sql, &[user]).await
}

const ESCALATION: Option<&str> = Some("SSESC");
const LAST_OWNER: Option<&str> = Some("SSOWN");
const PROTECTED_ROLE: Option<&str> = Some("SSROL");

// --- every company keeps an active owner ---------------------------------

#[sqlx::test(migrations = "../../../migrations")]
async fn the_last_active_owner_cannot_be_disabled_or_demoted(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;

    assert_eq!(
        disable(&pool, &acme, acme.owner, acme.owner)
            .await
            .as_deref(),
        LAST_OWNER
    );
    assert_eq!(
        unassign(&pool, &acme, acme.owner, acme.owner, owner_role)
            .await
            .as_deref(),
        LAST_OWNER
    );
    let (status,): (String,) = sqlx::query_as("SELECT status FROM users WHERE id = $1")
        .bind(acme.owner)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(status, "active");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn an_owner_can_go_while_another_active_owner_stays(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let second = member(&pool, &acme, &[owner_role]).await;
    let third = member(&pool, &acme, &[owner_role]).await;

    assert_eq!(disable(&pool, &acme, acme.owner, second).await, None);
    assert_eq!(
        unassign(&pool, &acme, acme.owner, third, owner_role).await,
        None
    );
    // A disabled owner doesn't count: Ana is the last active one now.
    assert_eq!(
        disable(&pool, &acme, acme.owner, acme.owner)
            .await
            .as_deref(),
        LAST_OWNER
    );
}

/// The rule binds every role, not only the app's: no write path may orphan a company.
#[sqlx::test(migrations = "../../../migrations")]
async fn even_the_superuser_cannot_orphan_a_company(pool: PgPool) {
    company(&pool, "ana@acme.test").await;

    let disabled = sqlx::query("UPDATE users SET status = 'disabled'")
        .execute(&pool)
        .await;
    let demoted = sqlx::query("DELETE FROM user_roles").execute(&pool).await;

    assert_eq!(sql_state(&disabled).as_deref(), LAST_OWNER);
    assert_eq!(sql_state(&demoted).as_deref(), LAST_OWNER);
}

/// Under REPEATABLE READ the check would count with a stale snapshot, so it
/// refuses to run at all.
#[sqlx::test(migrations = "../../../migrations")]
async fn owner_changes_refuse_repeatable_read(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let second = member(&pool, &acme, &[owner_role]).await;

    let mut tx = pool.begin().await.unwrap();
    for setup in [
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ",
        "SET LOCAL ROLE stockshift_app",
    ] {
        sqlx::query(setup).execute(&mut *tx).await.unwrap();
    }
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(acme.tenant.to_string())
    .bind(acme.owner.to_string())
    .execute(&mut *tx)
    .await
    .unwrap();
    sqlx::query("UPDATE users SET status = 'disabled' WHERE id = $1")
        .bind(second)
        .execute(&mut *tx)
        .await
        .unwrap();

    assert_eq!(sql_state(&tx.commit().await).as_deref(), LAST_OWNER);
}

// --- protected roles -------------------------------------------------------

#[sqlx::test(migrations = "../../../migrations")]
async fn the_owner_role_is_immutable(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let attempts = [
        "UPDATE roles SET name = 'Boss' WHERE id = $1",
        "UPDATE roles SET name = name WHERE id = $1",
        "INSERT INTO role_permissions (tenant_id, role_id, permission)
         VALUES (current_tenant_id(), $1, 'users.manage')",
        "DELETE FROM roles WHERE id = $1",
    ];
    for sql in attempts {
        let outcome = run_as(&pool, &acme, acme.owner, sql, &[owner_role]).await;
        assert_eq!(outcome.as_deref(), PROTECTED_ROLE, "owner ran: {sql}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn default_roles_are_editable_but_not_deletable(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let seller = system_role(&pool, &acme, "seller").await;

    let renamed = run_as(
        &pool,
        &acme,
        acme.owner,
        "UPDATE roles SET name = 'Caixa' WHERE id = $1",
        &[seller],
    )
    .await;
    let granted = run_as(
        &pool,
        &acme,
        acme.owner,
        "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'users.manage')",
        &[seller],
    )
    .await;
    let deleted = run_as(
        &pool,
        &acme,
        acme.owner,
        "DELETE FROM roles WHERE id = $1",
        &[seller],
    )
    .await;

    assert_eq!((renamed, granted), (None, None));
    assert_eq!(deleted.as_deref(), PROTECTED_ROLE);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn an_assigned_role_cannot_be_deleted(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let role = custom_role(&pool, &acme, &[]).await;
    member(&pool, &acme, &[role]).await;

    let deleted = run_as(
        &pool,
        &acme,
        acme.owner,
        "DELETE FROM roles WHERE id = $1",
        &[role],
    )
    .await;

    assert_eq!(deleted.as_deref(), Some("23001"), "restrict_violation");
}

// --- no privilege escalation ----------------------------------------------

fn subsets() -> Vec<Vec<&'static str>> {
    (0..4_usize)
        .map(|mask| {
            CATALOG
                .iter()
                .enumerate()
                .filter(|(bit, _)| mask & (1 << bit) != 0)
                .map(|(_, code)| *code)
                .collect()
        })
        .collect()
}

/// Exhaustive over the catalog: an actor whose permissions are A can grant
/// or revoke a role carrying R iff R ⊆ A.
#[sqlx::test(migrations = "../../../migrations")]
async fn roles_are_granted_and_revoked_only_within_the_actors_permissions(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    for held in subsets() {
        for carried in subsets() {
            let actor = member(&pool, &acme, &[custom_role(&pool, &acme, &held).await]).await;
            let role = custom_role(&pool, &acme, &carried).await;
            let target = member(&pool, &acme, &[]).await;
            let allowed = carried.iter().all(|code| held.contains(code));
            let expected = (!allowed).then_some("SSESC");

            let granted = assign(&pool, &acme, actor, target, role).await;
            assert_eq!(
                granted.as_deref(),
                expected,
                "grant {carried:?} holding {held:?}"
            );
            sqlx::query("INSERT INTO user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
                .bind(acme.tenant).bind(target).bind(role).execute(&pool).await.unwrap();
            let revoked = unassign(&pool, &acme, actor, target, role).await;
            assert_eq!(
                revoked.as_deref(),
                expected,
                "revoke {carried:?} holding {held:?}"
            );
        }
    }
}

/// The owner role has no permission rows, so "R ⊆ A" holds vacuously: the
/// owner check must be separate. A non-owner holding the whole catalog still
/// can't grant or revoke it, nor act on an owner.
#[sqlx::test(migrations = "../../../migrations")]
async fn only_owners_grant_revoke_or_manage_owners(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let almighty = member(&pool, &acme, &[custom_role(&pool, &acme, &CATALOG).await]).await;
    let target = member(&pool, &acme, &[]).await;

    assert_eq!(
        assign(&pool, &acme, almighty, target, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        assign(&pool, &acme, almighty, almighty, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        unassign(&pool, &acme, almighty, acme.owner, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        disable(&pool, &acme, almighty, acme.owner).await.as_deref(),
        ESCALATION
    );

    assert_eq!(
        assign(&pool, &acme, acme.owner, target, owner_role).await,
        None
    );
}

/// Resetting a password hands the actor the target's account, so acting on
/// someone who holds more is refused for every kind of write.
#[sqlx::test(migrations = "../../../migrations")]
async fn users_who_outrank_the_actor_are_out_of_reach(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let manager = member(&pool, &acme, &[system_role(&pool, &acme, "manager").await]).await;
    let admin = member(&pool, &acme, &[custom_role(&pool, &acme, &CATALOG).await]).await;
    let peer = member(&pool, &acme, &[system_role(&pool, &acme, "manager").await]).await;
    let writes = [
        "UPDATE users SET display_name = 'X' WHERE id = $1",
        "UPDATE users SET status = 'disabled' WHERE id = $1",
        "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1",
    ];
    for sql in writes {
        let above = write_user(&pool, &acme, manager, sql, admin).await;
        assert_eq!(
            sql_state(&above).as_deref(),
            ESCALATION,
            "{sql} on a superior"
        );
        let same = write_user(&pool, &acme, manager, sql, peer).await;
        assert!(same.is_ok(), "{sql} on a peer: {same:?}");
    }
}

/// Runs one write on `target` as `actor` and rolls back; `$2`, when the SQL
/// uses it, is a password hash.
async fn write_user(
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

#[sqlx::test(migrations = "../../../migrations")]
async fn role_permissions_change_only_within_the_actors_permissions(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let editor = member(
        &pool,
        &acme,
        &[custom_role(&pool, &acme, &["roles.manage"]).await],
    )
    .await;
    let plain = custom_role(&pool, &acme, &[]).await;
    let powerful = custom_role(&pool, &acme, &["users.manage"]).await;
    let add = "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'users.manage')";
    let add_held = "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'roles.manage')";
    let remove = "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'users.manage'";
    let rename = "UPDATE roles SET name = 'Renamed' WHERE id = $1";
    let delete = "DELETE FROM roles WHERE id = $1";

    assert_eq!(
        run_as(&pool, &acme, editor, add, &[plain]).await.as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, remove, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, add_held, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, rename, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, delete, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(run_as(&pool, &acme, editor, add_held, &[plain]).await, None);
}

/// The trap an AFTER trigger falls into: once the row is in, the actor
/// "holds" what they just gave themselves.
#[sqlx::test(migrations = "../../../migrations")]
async fn nobody_raises_their_own_permissions(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let own_role = custom_role(&pool, &acme, &["roles.manage"]).await;
    let editor = member(&pool, &acme, &[own_role]).await;
    let manager = member(&pool, &acme, &[system_role(&pool, &acme, "manager").await]).await;
    let powerful = custom_role(&pool, &acme, &["roles.manage", "users.manage"]).await;
    let grow = "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'users.manage')";

    assert_eq!(
        run_as(&pool, &acme, editor, grow, &[own_role])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        assign(&pool, &acme, manager, manager, powerful)
            .await
            .as_deref(),
        ESCALATION
    );
    let owner_role = system_role(&pool, &acme, "owner").await;
    assert_eq!(
        assign(&pool, &acme, manager, manager, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
}

/// Without app.user_id the triggers can't tell who acts: they refuse.
#[sqlx::test(migrations = "../../../migrations")]
async fn identity_writes_without_an_actor_are_refused(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let target = member(&pool, &acme, &[]).await;
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(acme.tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();

    let renamed = sqlx::query("UPDATE users SET display_name = 'X' WHERE id = $1")
        .bind(target)
        .execute(&mut *tx)
        .await;

    assert_eq!(sql_state(&renamed).as_deref(), ESCALATION);
}

// --- passwords and sessions --------------------------------------------------

#[sqlx::test(migrations = "../../../migrations")]
async fn passwords_the_app_writes_are_temporary(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let target = member(&pool, &acme, &[]).await;
    let insert = "INSERT INTO users (id, tenant_id, email, display_name, password_hash)
                  VALUES ($1, current_tenant_id(), 'new@acme.test', 'New', $2)";
    let update = "UPDATE users SET password_hash = $2 WHERE id = $1";
    let clear = "UPDATE users SET must_change_password = false WHERE id = $1";
    for (sql, id) in [(insert, Uuid::now_v7()), (update, target)] {
        let written = write_user(&pool, &acme, acme.owner, sql, id).await;
        assert_eq!(sql_state(&written).as_deref(), ESCALATION, "{sql}");
    }
    // Only the user clears a pending change, by choosing a password
    // (auth_change_password); a manager can't wave it through.
    sqlx::query("UPDATE users SET must_change_password = true WHERE id = $1")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    let cleared = write_user(&pool, &acme, acme.owner, clear, target).await;
    assert_eq!(sql_state(&cleared).as_deref(), ESCALATION);
}

/// The app writes hashes but still can't read them back (column grant, 0003).
#[sqlx::test(migrations = "../../../migrations")]
async fn password_hash_is_write_only_for_the_app(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let target = member(&pool, &acme, &[]).await;
    let mut tx = as_actor(&pool, &acme, acme.owner).await;

    let written = sqlx::query(
        "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1",
    )
    .bind(target)
    .bind(OTHER_HASH)
    .execute(&mut *tx)
    .await
    .unwrap();
    let read = sqlx::query("SELECT password_hash FROM users WHERE id = $1")
        .bind(target)
        .execute(&mut *tx)
        .await;

    assert_eq!(written.rows_affected(), 1);
    assert_eq!(sql_state(&read).as_deref(), Some("42501"));
}

async fn live_sessions(pool: &PgPool, user: Uuid) -> i64 {
    let (count,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM sessions WHERE user_id = $1 AND revoked_at IS NULL")
            .bind(user)
            .fetch_one(pool)
            .await
            .unwrap();
    count
}

async fn open_session(pool: &PgPool, company: &Company, user: Uuid) {
    sqlx::query(
        "INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
         VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '1 day')",
    )
    .bind(company.tenant)
    .bind(user)
    .bind(Uuid::now_v7().as_bytes().repeat(2))
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../../migrations")]
async fn disabling_or_issuing_a_temporary_password_revokes_every_session(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let disabled = member(&pool, &acme, &[]).await;
    let reset = member(&pool, &acme, &[]).await;
    let renamed = member(&pool, &acme, &[]).await;
    for user in [disabled, reset, renamed] {
        open_session(&pool, &acme, user).await;
        open_session(&pool, &acme, user).await;
    }

    assert_eq!(disable(&pool, &acme, acme.owner, disabled).await, None);
    let reset_sql =
        "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1";
    let mut tx = as_actor(&pool, &acme, acme.owner).await;
    sqlx::query(reset_sql)
        .bind(reset)
        .bind(OTHER_HASH)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let rename_sql = "UPDATE users SET display_name = 'Renamed' WHERE id = $1";
    assert_eq!(
        run_as(&pool, &acme, acme.owner, rename_sql, &[renamed]).await,
        None
    );
    let enable_sql = "UPDATE users SET status = 'active' WHERE id = $1";
    assert_eq!(
        run_as(&pool, &acme, acme.owner, enable_sql, &[disabled]).await,
        None
    );

    assert_eq!(
        live_sessions(&pool, disabled).await,
        0,
        "re-enabling revived sessions"
    );
    assert_eq!(live_sessions(&pool, reset).await, 0);
    assert_eq!(
        live_sessions(&pool, renamed).await,
        2,
        "a rename ended sessions"
    );
}

// --- tenant isolation --------------------------------------------------------

/// Another company's users and roles are invisible: writes match no row and
/// references fail, so the API can answer 404 for both.
#[sqlx::test(migrations = "../../../migrations")]
async fn another_companys_users_and_roles_are_out_of_reach(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "bia@globex.test").await;
    let their_role = custom_role(&pool, &globex, &[]).await;
    let their_seller = system_role(&pool, &globex, "seller").await;
    let mut tx = as_actor(&pool, &acme, acme.owner).await;
    let writes = [
        (
            "UPDATE users SET display_name = 'X' WHERE id = $1",
            globex.owner,
        ),
        (
            "UPDATE users SET status = 'disabled' WHERE id = $1",
            globex.owner,
        ),
        ("UPDATE roles SET name = 'X' WHERE id = $1", their_role),
        ("DELETE FROM roles WHERE id = $1", their_role),
        ("DELETE FROM user_roles WHERE user_id = $1", globex.owner),
        (
            "DELETE FROM role_permissions WHERE role_id = $1",
            their_seller,
        ),
    ];
    for (sql, id) in writes {
        let done = sqlx::query(sql).bind(id).execute(&mut *tx).await.unwrap();
        assert_eq!(done.rows_affected(), 0, "{sql}");
    }
    let (visible,): (i64,) = sqlx::query_as("SELECT count(*) FROM roles WHERE tenant_id = $1")
        .bind(globex.tenant)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(visible, 0);

    let crossed = sqlx::query(
        "INSERT INTO user_roles (tenant_id, user_id, role_id) VALUES (current_tenant_id(), $1, $2)",
    )
    .bind(acme.owner)
    .bind(their_role)
    .execute(&mut *tx)
    .await;
    assert!(crossed.is_err(), "assigned another company's role");
}
