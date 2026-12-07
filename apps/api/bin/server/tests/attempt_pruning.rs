//! Retention of auth attempts and the background task that applies it.
//! Time is injected (FixedClock, a channel-driven ticker, tokio's paused
//! clock), so nothing here waits on real time.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::sync::Arc;
use std::time::Duration;

use identity::IdentityDeps;
use kernel::FixedClock;
use platform::client_ip::ClientIpSource;
use sqlx::PgPool;
use stockshift_server::workers::{
    AttemptPruner, PRUNE_ATTEMPTS_EVERY, Ticker, prune_attempts_loop, prune_ticker,
};
use tokio::sync::{mpsc, oneshot};

mod support;

/// Ticks when the test sends; ends when the test drops the sender.
struct ChannelTicker(mpsc::UnboundedReceiver<()>);

impl Ticker for ChannelTicker {
    async fn tick(&mut self) -> bool {
        self.0.recv().await.is_some()
    }
}

fn ticker() -> (mpsc::UnboundedSender<()>, ChannelTicker) {
    let (tick, ticks) = mpsc::unbounded_channel();
    (tick, ChannelTicker(ticks))
}

fn deps(pool: &PgPool) -> IdentityDeps {
    support::test_state(pool.clone(), ClientIpSource::Peer).identity
}

/// One login and one signup attempt at `now - age`.
async fn insert_attempts(pool: &PgPool, now: &str, age: &str) {
    for sql in [
        "INSERT INTO login_attempts (email, ip, succeeded, attempted_at)
         VALUES ('ana@acme.test', '198.51.100.1', false, $1::timestamptz - $2::interval)",
        "INSERT INTO signup_attempts (ip, attempted_at)
         VALUES ('198.51.100.1', $1::timestamptz - $2::interval)",
    ] {
        sqlx::query(sql)
            .bind(now)
            .bind(age)
            .execute(pool)
            .await
            .unwrap();
    }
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

const NOW: &str = "2026-03-01T12:00:00Z";

/// Pins the retention at one day, to the second, against a fixed clock.
#[sqlx::test(migrations = "../../migrations")]
async fn pruning_keeps_exactly_one_day_of_attempts(pool: PgPool) {
    insert_attempts(&pool, NOW, "24 hours 1 second").await;
    insert_attempts(&pool, NOW, "23 hours 59 minutes 59 seconds").await;
    let mut deps = deps(&pool);
    let (now,) = sqlx::query_as("SELECT $1::timestamptz")
        .bind(NOW)
        .fetch_one(&pool)
        .await
        .unwrap();
    deps.clock = Arc::new(FixedClock(now));

    let pruned = identity::prune_attempts(&deps).await.unwrap();

    assert_eq!((pruned.login, pruned.signup), (1, 1));
    assert_eq!(counts(&pool).await, (1, 1));
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_task_prunes_on_every_tick(pool: PgPool) {
    insert_attempts(&pool, "now", "2 days").await;
    insert_attempts(&pool, "now", "1 minute").await;
    let (tick, ticker) = ticker();
    let pruner = AttemptPruner::spawn(deps(&pool), ticker);

    tick.send(()).unwrap();
    tick.send(()).unwrap();
    drop(tick);

    assert_eq!(pruner.join().await, 2);
    assert_eq!(counts(&pool).await, (1, 1));
}

/// A failing run (database gone) is logged; the loop keeps serving ticks.
#[sqlx::test(migrations = "../../migrations")]
async fn a_failed_run_does_not_stop_the_task(pool: PgPool) {
    let deps = deps(&pool);
    pool.close().await;
    let (tick, ticker) = ticker();
    let (_keep_running, stop) = oneshot::channel();

    tick.send(()).unwrap();
    tick.send(()).unwrap();
    drop(tick);

    assert_eq!(prune_attempts_loop(deps, ticker, stop).await, 2);
}

/// Graceful shutdown: stop() ends a loop that is waiting for its next tick.
#[sqlx::test(migrations = "../../migrations")]
async fn stop_ends_the_task_between_ticks(pool: PgPool) {
    let (_tick, ticker) = ticker(); // held: the ticker never ends by itself
    let pruner = AttemptPruner::spawn(deps(&pool), ticker);

    let runs = tokio::time::timeout(Duration::from_secs(10), pruner.stop()).await;

    assert_eq!(runs.unwrap(), 0);
}

/// The production ticker runs once at startup, then every hour. Paused
/// tokio time auto-advances to each deadline, so this takes no real time.
#[tokio::test(start_paused = true)]
async fn the_production_ticker_fires_at_startup_then_hourly() {
    assert_eq!(PRUNE_ATTEMPTS_EVERY, Duration::from_secs(60 * 60));
    let start = tokio::time::Instant::now();
    let mut ticker = prune_ticker(PRUNE_ATTEMPTS_EVERY);

    assert!(Ticker::tick(&mut ticker).await);
    assert_eq!(start.elapsed(), Duration::ZERO);
    assert!(Ticker::tick(&mut ticker).await);
    assert_eq!(start.elapsed(), PRUNE_ATTEMPTS_EVERY);
    assert!(Ticker::tick(&mut ticker).await);
    assert_eq!(start.elapsed(), 2 * PRUNE_ATTEMPTS_EVERY);
}
