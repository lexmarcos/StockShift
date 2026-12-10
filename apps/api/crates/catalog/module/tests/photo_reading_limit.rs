//! The per-company photo-reading limit (migration 0018), in the database:
//! claims stop at the limit, count only the company's own readings, can't
//! overshoot when concurrent, and the app role can't erase them. Pruning
//! crosses companies only through its definer function.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use platform::db::Database;
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};

mod support;

use support::{Company, as_app, company};

const LIMIT: i32 = 3;

async fn claim(pool: &PgPool, who: &Company, limit: i32) -> bool {
    let mut tx = as_app(pool, who).await;
    let (claimed,): (bool,) =
        sqlx::query_as("SELECT catalog_claim_photo_reading(now() - interval '1 hour', $1)")
            .bind(limit)
            .fetch_one(&mut *tx)
            .await
            .unwrap();
    tx.commit().await.unwrap();
    claimed
}

async fn readings(pool: &PgPool) -> i64 {
    let (count,): (i64,) = sqlx::query_as("SELECT count(*) FROM photo_readings")
        .fetch_one(pool)
        .await
        .unwrap();
    count
}

#[sqlx::test(migrations = "../../../migrations")]
async fn claims_stop_at_the_limit_per_company(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "eve@globex.test").await;
    for n in 0..LIMIT {
        assert!(claim(&pool, &acme, LIMIT).await, "claim {n}");
    }

    assert!(!claim(&pool, &acme, LIMIT).await, "over the limit");
    assert!(
        claim(&pool, &globex, LIMIT).await,
        "another company has its own limit"
    );
    // A refused reading isn't recorded: waiting out the window is enough.
    assert_eq!(readings(&pool).await, i64::from(LIMIT) + 1);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn readings_before_the_window_do_not_count(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    sqlx::query(
        "INSERT INTO photo_readings (tenant_id, read_at)
         SELECT $1, now() - interval '61 minutes' FROM generate_series(1, 3)",
    )
    .bind(acme.tenant)
    .execute(&pool)
    .await
    .unwrap();

    assert!(claim(&pool, &acme, LIMIT).await);
}

/// Outside a tenant the claim refuses to run rather than count nothing.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_claim_without_a_company_fails(pool: PgPool) {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();

    let result = sqlx::query("SELECT catalog_claim_photo_reading(now() - interval '1 hour', 3)")
        .execute(&mut *tx)
        .await;

    assert!(result.is_err());
}

/// A deleted or back-dated row would be a free reading.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_cannot_erase_or_back_date_readings(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    claim(&pool, &acme, LIMIT).await;
    for sql in [
        "DELETE FROM photo_readings",
        "UPDATE photo_readings SET read_at = now() - interval '2 hours'",
        "SELECT catalog_prune_photo_readings(now())",
    ] {
        let mut tx = as_app(&pool, &acme).await;
        sqlx::query(sql).execute(&mut *tx).await.ok();
        tx.commit().await.ok();
    }
    // The app role may call the prune function (the server's task does), but
    // it never deletes inside the window, whatever cutoff it is given.
    assert_eq!(readings(&pool).await, 1);
}

/// Count + insert are atomic per company: the first claim's transaction
/// stays open (its row invisible to others); a second claim must wait for
/// it and then see it. It commits only once the second is seen waiting on
/// the lock or already done (which would be the bug).
#[sqlx::test(migrations = "../../../migrations")]
async fn a_claim_waits_for_a_concurrent_claim_of_the_same_company(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let mut first = as_app(&pool, &acme).await;
    let (claimed,): (bool,) =
        sqlx::query_as("SELECT catalog_claim_photo_reading(now() - interval '1 hour', 1)")
            .fetch_one(&mut *first)
            .await
            .unwrap();
    assert!(claimed);

    let second_pool = pool.clone();
    let second = tokio::spawn(async move { claim(&second_pool, &acme, 1).await });
    wait_until_blocked_or_done(&pool, &second).await;
    first.commit().await.unwrap();

    assert!(
        !second.await.unwrap(),
        "second claim slipped past the first"
    );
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

/// Every company's rows past the retention go; younger ones stay.
#[sqlx::test(migrations = "../../../migrations")]
async fn pruning_keeps_exactly_the_retention_across_companies(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "eve@globex.test").await;
    let now = OffsetDateTime::now_utc();
    let retention = Duration::try_from(catalog::PHOTO_READING_RETENTION).unwrap();
    for (tenant, age) in [
        (acme.tenant, retention + Duration::seconds(1)),
        (globex.tenant, retention + Duration::seconds(1)),
        (acme.tenant, retention - Duration::seconds(1)),
    ] {
        sqlx::query("INSERT INTO photo_readings (tenant_id, read_at) VALUES ($1, $2)")
            .bind(tenant)
            .bind(now - age)
            .execute(&pool)
            .await
            .unwrap();
    }

    let deleted = catalog::prune_photo_readings(&Database::from_pool(pool.clone()), now)
        .await
        .unwrap();

    assert_eq!(deleted, 2);
    assert_eq!(readings(&pool).await, 1);
}
