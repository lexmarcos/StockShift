//! The user/role management rules of migration 0006 at the database: last
//! active owner, protected roles, temporary passwords and sessions, tenant
//! isolation. Writes run as `stockshift_app` (support::as_actor): the compose
//! login is a superuser and would bypass RLS and privileges. Setup runs as
//! the superuser (the escalation checks skip it, so setup can build any state).

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::UserId;
use platform::auth::password::PasswordHash;
use platform::auth::session_token::SessionToken;
use platform::auth::store::AuthStore;
use platform::db::Database;
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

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

/// Under REPEATABLE READ or SERIALIZABLE the count would use the
/// transaction's first snapshot, possibly older than a concurrent removal's
/// commit, so the check refuses to run at all.
#[sqlx::test(migrations = "../../../migrations")]
async fn owner_changes_need_read_committed(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let second = member(&pool, &acme, &[owner_role]).await;

    for level in ["REPEATABLE READ", "SERIALIZABLE"] {
        let mut tx = pool.begin().await.unwrap();
        let isolation = format!("SET TRANSACTION ISOLATION LEVEL {level}");
        sqlx::query(sqlx::AssertSqlSafe(isolation))
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("SET LOCAL ROLE stockshift_app")
            .execute(&mut *tx)
            .await
            .unwrap();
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

        assert_eq!(
            sql_state(&tx.commit().await).as_deref(),
            LAST_OWNER,
            "{level}"
        );
    }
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

/// A login that opens its session while a disable is in flight must not
/// slip past the revocation: it waits for the disable, then is refused.
/// Deterministic: the disable commits only once the login is seen waiting on
/// a lock, or has already finished (the bug).
#[sqlx::test(migrations = "../../../migrations")]
async fn a_login_racing_a_disable_gets_no_session(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let target = member(&pool, &acme, &[]).await;
    let mut disabling = as_actor(&pool, &acme, acme.owner).await;
    sqlx::query("UPDATE users SET status = 'disabled' WHERE id = $1")
        .bind(target)
        .execute(&mut *disabling)
        .await
        .unwrap();

    let store = AuthStore::new(Database::from_pool(pool.clone()));
    let token = SessionToken::from_bytes_for_tests([7; 32]);
    let now = time::OffsetDateTime::now_utc();
    let verified = PasswordHash::parse(FAKE_HASH.to_owned()).unwrap();
    let login = tokio::spawn(async move {
        store
            .open_session(UserId::from_uuid(target), &verified, &token.hash(), now)
            .await
    });
    wait_until_blocked_or_done(&pool, &login).await;
    disabling.commit().await.unwrap();

    assert!(
        !login.await.unwrap().unwrap(),
        "a session opened past the disable"
    );
    assert_eq!(live_sessions(&pool, target).await, 0);
}

async fn wait_until_blocked_or_done<T>(pool: &PgPool, task: &tokio::task::JoinHandle<T>) {
    let condition = async {
        while !task.is_finished() && !waiting_on_a_row(pool).await {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), condition)
        .await
        .unwrap();
}

async fn waiting_on_a_row(pool: &PgPool) -> bool {
    let (waiting,): (bool,) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND wait_event IN ('transactionid', 'tuple'))",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    waiting
}
