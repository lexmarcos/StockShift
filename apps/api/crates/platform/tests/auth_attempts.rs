//! Signup limit and attempt retention (migration 0005). The functions are
//! called through `AuthStore`, which runs as `stockshift_app` (proven by
//! `the_door_runs_as_the_app_role`); privilege checks switch to it explicitly.
//! Setup and inspection run as the compose superuser.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::net::IpAddr;

use platform::auth::store::{AuthStore, PrunedAttempts};
use platform::db::Database;
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};

const LIMIT: i32 = 3;

fn ip(last: u8) -> IpAddr {
    IpAddr::from([198, 51, 100, last])
}

fn store(pool: &PgPool) -> AuthStore {
    AuthStore::new(Database::from_pool(pool.clone()))
}

fn an_hour_ago() -> OffsetDateTime {
    OffsetDateTime::now_utc() - Duration::hours(1)
}

/// (login_attempts, signup_attempts) row counts.
async fn counts(pool: &PgPool) -> (i64, i64) {
    sqlx::query_as(
        "SELECT (SELECT count(*) FROM login_attempts), (SELECT count(*) FROM signup_attempts)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn claim(pool: &PgPool, from: IpAddr, since: OffsetDateTime) -> bool {
    store(pool)
        .claim_signup_attempt(from, since, LIMIT)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn signup_claims_stop_at_the_limit_per_ip(pool: PgPool) {
    for n in 0..LIMIT {
        assert!(claim(&pool, ip(1), an_hour_ago()).await, "claim {n}");
    }

    assert!(!claim(&pool, ip(1), an_hour_ago()).await, "over the limit");
    assert!(claim(&pool, ip(2), an_hour_ago()).await, "other IP");
    // Refused attempts aren't recorded: waiting out the window is enough.
    assert_eq!(counts(&pool).await.1, i64::from(LIMIT) + 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn signup_claims_before_the_window_do_not_count(pool: PgPool) {
    for _ in 0..LIMIT {
        claim(&pool, ip(1), an_hour_ago()).await;
    }

    // A window that starts after those attempts = time has passed.
    let later = OffsetDateTime::now_utc() + Duration::seconds(1);
    assert!(claim(&pool, ip(1), later).await);
}

/// The per-IP lock makes count + insert atomic: a burst of concurrent
/// requests from one IP gets exactly LIMIT through, not "all that raced".
#[sqlx::test(migrations = "../../migrations")]
async fn concurrent_signup_claims_never_exceed_the_limit(pool: PgPool) {
    let since = an_hour_ago();
    let claims = (0..8).map(|_| {
        let store = store(&pool);
        tokio::spawn(async move { store.claim_signup_attempt(ip(1), since, LIMIT).await })
    });

    let mut granted = 0;
    for handle in claims.collect::<Vec<_>>() {
        if handle.await.unwrap().unwrap() {
            granted += 1;
        }
    }

    assert_eq!(granted, LIMIT);
}

/// One login and one signup attempt made `minutes` ago.
async fn insert_attempts_aged(pool: &PgPool, minutes: i32) {
    sqlx::query(
        "INSERT INTO login_attempts (email, ip, succeeded, attempted_at)
         VALUES ('ana@acme.test', '198.51.100.1', false, now() - make_interval(mins => $1))",
    )
    .bind(minutes)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO signup_attempts (ip, attempted_at)
         VALUES ('198.51.100.1', now() - make_interval(mins => $1))",
    )
    .bind(minutes)
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn prune_deletes_only_attempts_older_than_the_cutoff(pool: PgPool) {
    insert_attempts_aged(&pool, 3 * 60).await;
    insert_attempts_aged(&pool, 1).await;

    let pruned = store(&pool)
        .prune_attempts(OffsetDateTime::now_utc() - Duration::hours(2))
        .await
        .unwrap();

    assert_eq!(
        pruned,
        PrunedAttempts {
            login: 1,
            signup: 1
        }
    );
    assert_eq!(counts(&pool).await, (1, 1));
}

/// The attempt tables are reachable only through the auth_* functions.
#[sqlx::test(migrations = "../../migrations")]
async fn app_role_cannot_touch_attempt_tables_directly(pool: PgPool) {
    let forbidden = [
        "SELECT count(*) FROM signup_attempts",
        "INSERT INTO signup_attempts (ip) VALUES ('198.51.100.1')",
        "DELETE FROM signup_attempts",
        "DELETE FROM login_attempts",
    ];
    for sql in forbidden {
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("SET LOCAL ROLE stockshift_app")
            .execute(&mut *tx)
            .await
            .unwrap();
        let denied = sqlx::query(sql).execute(&mut *tx).await.unwrap_err();
        let code = denied.as_database_error().and_then(|db| db.code());
        assert_eq!(code.as_deref(), Some("42501"), "app role ran: {sql}");
    }
}
