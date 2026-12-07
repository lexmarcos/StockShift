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

/// A NULL argument (a caller bug) must not read as "allowed": STRICT turns
/// the answer into NULL, which `AuthStore` can't decode as a bool (500).
#[sqlx::test(migrations = "../../migrations")]
async fn a_claim_without_a_limit_fails_closed(pool: PgPool) {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    let (claimed,): (Option<bool>,) = sqlx::query_as(
        "SELECT auth_claim_signup_attempt('198.51.100.1', now() - interval '1 hour', NULL)",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();

    assert_eq!(claimed, None);
    assert_eq!(counts(&pool).await.1, 0, "a NULL-limit claim was recorded");
}

/// Count + insert are atomic per IP. The first claim's transaction stays
/// open, so its row is invisible to others: without the per-IP lock a second
/// claim would count zero and slip in. With it, the second waits, then sees
/// the first. Deterministic: the first commits only once the second is
/// either seen waiting on the lock or already finished (the bug).
#[sqlx::test(migrations = "../../migrations")]
async fn a_claim_waits_for_a_concurrent_claim_from_the_same_ip(pool: PgPool) {
    let since = an_hour_ago();
    let mut first = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *first)
        .await
        .unwrap();
    let (claimed,): (bool,) = sqlx::query_as("SELECT auth_claim_signup_attempt($1::inet, $2, 1)")
        .bind(ip(1).to_string())
        .bind(since)
        .fetch_one(&mut *first)
        .await
        .unwrap();
    assert!(claimed);

    let store = store(&pool);
    let second = tokio::spawn(async move { store.claim_signup_attempt(ip(1), since, 1).await });
    wait_until_blocked_or_done(&pool, &second).await;
    first.commit().await.unwrap();

    let second_claimed = second.await.unwrap().unwrap();
    assert!(!second_claimed, "second claim slipped past the first");
}

async fn wait_until_blocked_or_done<T>(pool: &PgPool, task: &tokio::task::JoinHandle<T>) {
    let condition = async {
        while !task.is_finished() && !waiting_on_advisory_lock(pool).await {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), condition)
        .await
        .unwrap();
}

async fn waiting_on_advisory_lock(pool: &PgPool) -> bool {
    let (waiting,): (bool,) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory')",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    waiting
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
