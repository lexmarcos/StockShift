//! A replaced password restarts the per-email login failure count
//! (migration 0007): `users.password_changed_at`, stamped by a trigger and
//! read by `auth_login_failures`. The store runs as `stockshift_app`; setup
//! runs as the compose superuser.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::net::IpAddr;

use platform::auth::store::{AuthStore, LoginFailures};
use platform::db::Database;
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
const OTHER_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$b3RoZXJzYWx0$b3RoZXJoYXNo";
const EMAIL: &str = "ana@acme.test";

fn ip() -> IpAddr {
    IpAddr::from([198, 51, 100, 1])
}

fn store(pool: &PgPool) -> AuthStore {
    AuthStore::new(Database::from_pool(pool.clone()))
}

/// Company with one owner (`EMAIL`); returns (tenant, user).
async fn signup(pool: &PgPool) -> (Uuid, Uuid) {
    let (tenant, user) = (Uuid::now_v7(), Uuid::now_v7());
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, $3, 'Ana', $4, $5, $6, now() + interval '30 days')",
    )
    .bind(tenant)
    .bind(user)
    .bind(EMAIL)
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(vec![1_u8; 32])
    .execute(pool)
    .await
    .unwrap();
    (tenant, user)
}

async fn fail_logins(pool: &PgPool, times: i32) {
    for _ in 0..times {
        store(pool)
            .record_login_attempt(EMAIL, ip(), false)
            .await
            .unwrap();
    }
}

async fn failures(pool: &PgPool) -> LoginFailures {
    let since = OffsetDateTime::now_utc() - Duration::minutes(15);
    store(pool)
        .login_failures(EMAIL, ip(), since)
        .await
        .unwrap()
}

async fn replace_password(pool: &PgPool, user: Uuid, hash: &str) {
    sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1")
        .bind(user)
        .bind(hash)
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_new_password_restarts_the_email_count_but_not_the_ip_count(pool: PgPool) {
    let (_, user) = signup(&pool).await;
    fail_logins(&pool, 5).await;
    assert_eq!(
        failures(&pool).await,
        LoginFailures {
            by_email: 5,
            by_ip: 5
        }
    );

    replace_password(&pool, user, OTHER_HASH).await;
    assert_eq!(
        failures(&pool).await,
        LoginFailures {
            by_email: 0,
            by_ip: 5
        }
    );

    fail_logins(&pool, 1).await;
    assert_eq!(
        failures(&pool).await,
        LoginFailures {
            by_email: 1,
            by_ip: 6
        }
    );
}

/// Writing the same hash back (or any other column) is no new password.
#[sqlx::test(migrations = "../../migrations")]
async fn only_a_different_hash_restarts_the_count(pool: PgPool) {
    let (_, user) = signup(&pool).await;
    fail_logins(&pool, 3).await;

    replace_password(&pool, user, FAKE_HASH).await;
    sqlx::query("UPDATE users SET display_name = 'Ana B' WHERE id = $1")
        .bind(user)
        .execute(&pool)
        .await
        .unwrap();

    assert_eq!(failures(&pool).await.by_email, 3);
}

/// The marker is the database's: the app role can neither read nor set it,
/// so it can't lift a lockout without replacing the password.
#[sqlx::test(migrations = "../../migrations")]
async fn app_role_cannot_read_or_set_the_marker(pool: PgPool) {
    let (tenant, user) = signup(&pool).await;
    for sql in [
        "SELECT password_changed_at FROM users WHERE id = $1",
        "UPDATE users SET password_changed_at = now() WHERE id = $1",
    ] {
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("SET LOCAL ROLE stockshift_app")
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query(
            "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
        )
        .bind(tenant.to_string())
        .bind(user.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
        let denied = sqlx::query(sql).bind(user).execute(&mut *tx).await;
        let code = denied
            .err()
            .and_then(|error| error.as_database_error()?.code().map(|c| c.into_owned()));
        assert_eq!(code.as_deref(), Some("42501"), "{sql}");
    }
}
