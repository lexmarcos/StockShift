//! Background work started by `serve` (never by `migrate` or `openapi`).

use std::future::Future;
use std::time::Duration;

use identity::IdentityDeps;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio::time::{Interval, MissedTickBehavior};

/// How often old auth attempts are deleted. With a 24 h retention, hourly
/// keeps the tables at about a day of rows; a constant, since there is no
/// operational reason to tune it per deployment.
pub const PRUNE_ATTEMPTS_EVERY: Duration = Duration::from_secs(60 * 60);

/// When the next run is due. Injected so tests drive the loop tick by tick
/// instead of waiting on real time.
pub trait Ticker: Send {
    /// Resolves at the next tick; `false` means no more ticks will come.
    fn tick(&mut self) -> impl Future<Output = bool> + Send;
}

impl Ticker for Interval {
    async fn tick(&mut self) -> bool {
        Interval::tick(self).await;
        true
    }
}

/// Fires at once, then every `every`. After a stall (suspended host, slow
/// database) it waits a full period instead of bursting to catch up.
///
/// ```ignore
/// let ticker = workers::prune_ticker(workers::PRUNE_ATTEMPTS_EVERY);
/// ```
pub fn prune_ticker(every: Duration) -> Interval {
    let mut interval = tokio::time::interval(every);
    interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
    interval
}

/// The running pruning task. Call [`AttemptPruner::stop`] on shutdown.
#[derive(Debug)]
pub struct AttemptPruner {
    stop: oneshot::Sender<()>,
    task: JoinHandle<u64>,
}

impl AttemptPruner {
    /// Spawns the pruning loop on the current runtime.
    ///
    /// ```ignore
    /// let pruner = AttemptPruner::spawn(deps, prune_ticker(PRUNE_ATTEMPTS_EVERY));
    /// pruner.stop().await;
    /// ```
    pub fn spawn(deps: IdentityDeps, ticker: impl Ticker + 'static) -> Self {
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(prune_attempts_loop(deps, ticker, stopped));
        Self { stop, task }
    }

    /// Asks the loop to stop (a run in progress finishes first) and waits.
    /// Returns how many runs it made.
    pub async fn stop(self) -> u64 {
        // An Err only means the loop already ended on its own.
        let _ = self.stop.send(());
        runs_of(self.task).await
    }

    /// Waits for the loop to end on its own (its ticker ran out). Holds the
    /// stop sender meanwhile: dropping it would also stop the loop.
    pub async fn join(self) -> u64 {
        let Self { stop, task } = self;
        let runs = runs_of(task).await;
        drop(stop);
        runs
    }
}

async fn runs_of(task: JoinHandle<u64>) -> u64 {
    match task.await {
        Ok(runs) => runs,
        Err(error) => {
            tracing::error!(%error, "attempt pruning task failed");
            0
        }
    }
}

/// Prunes on every tick until `stop` fires or the ticker ends; returns the
/// number of runs. A failed run is logged and the loop goes on: pruning is
/// housekeeping and must never take the server down.
pub async fn prune_attempts_loop(
    deps: IdentityDeps,
    mut ticker: impl Ticker,
    mut stop: oneshot::Receiver<()>,
) -> u64 {
    let mut runs = 0;
    loop {
        tokio::select! {
            biased;
            _ = &mut stop => break,
            ticked = ticker.tick() => if !ticked { break },
        }
        prune_once(&deps).await;
        runs += 1;
    }
    tracing::info!(runs, "attempt pruning stopped");
    runs
}

/// Also prunes the catalog's photo readings and the sales' card charge
/// returns (the rows their hourly limits count): same housekeeping, same
/// schedule, so one task. The identity deps carry the database and the
/// clock they all need.
async fn prune_once(deps: &IdentityDeps) {
    match identity::prune_attempts(deps).await {
        Ok(pruned) => tracing::info!(
            login_deleted = pruned.login,
            signup_deleted = pruned.signup,
            "pruned old auth attempts"
        ),
        Err(error) => tracing::error!(%error, "pruning auth attempts failed"),
    }
    match catalog::prune_photo_readings(&deps.db, deps.clock.now()).await {
        Ok(deleted) => tracing::info!(deleted, "pruned old photo readings"),
        Err(error) => tracing::error!(%error, "pruning photo readings failed"),
    }
    match sales::prune_charge_returns(&deps.db, deps.clock.now()).await {
        Ok(deleted) => tracing::info!(deleted, "pruned old card charge returns"),
        Err(error) => tracing::error!(%error, "pruning card charge returns failed"),
    }
}
