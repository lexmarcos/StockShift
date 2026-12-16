//! The public return's database functions (migration 0025), called as the
//! app role with no company, like the route does: what
//! `sales_record_charge_return` writes and what it never tells, who may
//! call it, and the per-IP limit with its pruning (signup's rules, 0005).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use platform::db::Database;
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/charges.rs"]
mod charges;

use charges::*;
use support::*;

/// A transaction of the public route: the app role, no company, no user.
async fn as_nobody(pool: &PgPool) -> Tx {
    let mut tx = pool.begin().await.unwrap();
    run(&mut tx, "SET LOCAL ROLE stockshift_app").await.unwrap();
    tx
}

fn return_sql(n: u8, aut: &str, at: &str) -> String {
    format!(
        "SELECT sales_record_charge_return('{}', uuidv7(), '{aut}', 'visa', {at})",
        order_ref(n)
    )
}

async fn returned(pool: &PgPool, n: u8, aut: &str, at: &str) {
    let mut tx = as_nobody(pool).await;
    run(&mut tx, &return_sql(n, aut, at)).await.unwrap();
    tx.commit().await.unwrap();
}

/// (status, aut, whether every code and the time are set) of a charge.
async fn codes(pool: &PgPool, charge: Uuid) -> (String, Option<String>, bool) {
    sqlx::query_as(
        "SELECT status, aut, num_nulls(nsu, aut, card_brand, returned_at) = 0
         FROM card_charges WHERE id = $1",
    )
    .bind(charge)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// Whatever the status, also once it paid a sale; never the status itself.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_return_fills_the_codes_once_and_never_the_status(pool: PgPool) {
    let shop = charge_shop(&pool, 1).await;
    let who = (shop.seller, shop.natal);
    for (n, statuses, stays) in [
        (1, [].as_slice(), "open"),
        (2, &["declined"], "declined"),
        (3, &["approved"], "approved"),
        (4, &["approved", "refunded"], "refunded"),
    ] {
        let id = charge_in(&pool, &shop, who, n, statuses).await;
        returned(&pool, n, "FIRST1", "now()").await;
        returned(&pool, n, "SECOND", "now()").await;
        let first = (stays.to_owned(), Some("FIRST1".to_owned()), true);
        assert_eq!(codes(&pool, id).await, first, "{stays}");
    }
    let paid = approved(&pool, &shop, 5).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    sell_with(&mut tx, &shop, (&code(1), paid)).await.unwrap();
    tx.commit().await.unwrap();
    returned(&pool, 5, "LATER1", "now()").await;
    assert_eq!(codes(&pool, paid).await.1.as_deref(), Some("LATER1"));
}

/// Two returns at once: the second waits for the first and finds the codes
/// there.
#[sqlx::test(migrations = "../../../migrations")]
async fn racing_returns_keep_the_first(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let id = approved(&pool, &shop, 1).await;
    let mut first = as_nobody(&pool).await;
    run(&mut first, &return_sql(1, "FIRST1", "now()"))
        .await
        .unwrap();
    let other = pool.clone();
    let second = tokio::spawn(async move { returned(&other, 1, "SECOND", "now()").await });
    until_waiting_on_a_lock(&pool, &second).await;
    first.commit().await.unwrap();
    second.await.unwrap();
    assert_eq!(codes(&pool, id).await.1.as_deref(), Some("FIRST1"));
}

/// 24 hours from created_at, on the instant the API passes.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_return_is_taken_for_24_hours(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let id = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let terms = "'debit_card', 1000, 1, '2026-12-15 12:00:00+00'";
    run(&mut tx, &charge_with_sql(id, shop.natal, 1, terms))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    returned(&pool, 1, "TOOLATE", "'2026-12-16 12:00:00+00'").await;
    assert_eq!(codes(&pool, id).await.1, None);
    returned(&pool, 1, "INTIME", "'2026-12-16 11:59:59.999+00'").await;
    assert_eq!(codes(&pool, id).await.1.as_deref(), Some("INTIME"));
}

/// Found, unknown, expired or returned before: the same void answer. With
/// no company, the app role sees no charge and changes none by itself.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_return_tells_nothing_and_opens_nothing_else(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let id = approved(&pool, &shop, 1).await;
    for (n, at) in [
        (1, "now()"),
        (1, "now()"),
        (9, "now()"),
        (1, "now() + interval '2 days'"),
    ] {
        let mut tx = as_nobody(&pool).await;
        let said: (String, bool) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT pg_typeof(r)::text, r IS NULL FROM ({}) AS t (r)",
            return_sql(n, "A1", at)
        )))
        .fetch_one(&mut *tx)
        .await
        .unwrap();
        assert_eq!(said, ("void".to_owned(), true), "{n} {at}");
        assert_eq!(count(&mut tx, "SELECT count(*) FROM card_charges").await, 0);
        let sql = status_sql(id, "refunded");
        run(&mut tx, &sql).await.unwrap();
        tx.commit().await.unwrap();
    }
    assert_eq!(codes(&pool, id).await.0, "approved");
}

/// The definer functions run for the app role and no other login.
#[sqlx::test(migrations = "../../../migrations")]
async fn only_the_app_role_calls_the_return_functions(pool: PgPool) {
    let functions: Vec<(String, String, bool, bool)> = sqlx::query_as(
        "SELECT p.proname::text, pg_get_userbyid(p.proowner)::text, p.prosecdef,
                (SELECT array_agg(a.grantee::regrole::text)
                   FROM aclexplode(p.proacl) a WHERE a.grantee <> p.proowner)
                = ARRAY['stockshift_app']
         FROM pg_proc p
         WHERE p.proname IN ('sales_record_charge_return', 'sales_claim_charge_return',
                             'sales_prune_charge_returns')
         ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(functions.len(), 3);
    for (name, owner, definer, app_only) in functions {
        assert_eq!(owner, "stockshift_auth", "{name}");
        assert!(definer && app_only, "{name}");
    }
}

const LIMIT: i32 = 3;

async fn claim_in(tx: &mut Tx, ip: &str, limit: Option<i32>) -> Option<bool> {
    let (claimed,): (Option<bool>,) =
        sqlx::query_as("SELECT sales_claim_charge_return($1::inet, now() - interval '1 hour', $2)")
            .bind(ip)
            .bind(limit)
            .fetch_one(&mut **tx)
            .await
            .unwrap();
    claimed
}

async fn claim(pool: &PgPool, ip: &str, limit: Option<i32>) -> Option<bool> {
    let mut tx = as_nobody(pool).await;
    let claimed = claim_in(&mut tx, ip, limit).await;
    tx.commit().await.unwrap();
    claimed
}

async fn attempts(pool: &PgPool) -> i64 {
    let (n,): (i64,) = sqlx::query_as("SELECT count(*) FROM charge_return_attempts")
        .fetch_one(pool)
        .await
        .unwrap();
    n
}

async fn attempt_aged(pool: &PgPool, age: Duration) {
    sqlx::query(
        "INSERT INTO charge_return_attempts (ip, attempted_at) VALUES ('198.51.100.1', $1)",
    )
    .bind(OffsetDateTime::now_utc() - age)
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../../migrations")]
async fn claims_stop_at_the_limit_per_ip_within_the_window(pool: PgPool) {
    for _ in 0..LIMIT {
        attempt_aged(&pool, Duration::minutes(61)).await;
    }
    for n in 0..LIMIT {
        let claimed = claim(&pool, "198.51.100.1", Some(LIMIT)).await;
        assert_eq!(claimed, Some(true), "claim {n}");
    }
    let before = attempts(&pool).await;
    assert_eq!(claim(&pool, "198.51.100.1", Some(LIMIT)).await, Some(false));
    assert_eq!(claim(&pool, "198.51.100.1", None).await, None, "NULL limit");
    assert_eq!(attempts(&pool).await, before, "a refusal isn't recorded");
    assert_eq!(claim(&pool, "198.51.100.2", Some(LIMIT)).await, Some(true));
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_claim_waits_for_a_concurrent_claim_from_the_same_ip(pool: PgPool) {
    let mut first = as_nobody(&pool).await;
    let claimed = claim_in(&mut first, "198.51.100.1", Some(1)).await;
    assert_eq!(claimed, Some(true));
    let other = pool.clone();
    let second = tokio::spawn(async move { claim(&other, "198.51.100.1", Some(1)).await });
    until_waiting_on_a_lock(&pool, &second).await;
    first.commit().await.unwrap();
    assert_eq!(second.await.unwrap(), Some(false));
}

/// A day is kept; and whatever cutoff the app role passes, nothing the
/// limit still counts goes.
#[sqlx::test(migrations = "../../../migrations")]
async fn pruning_keeps_the_retention_and_never_the_window_less(pool: PgPool) {
    let retention = Duration::try_from(sales::CHARGE_RETURN_RETENTION).unwrap();
    attempt_aged(&pool, retention + Duration::seconds(5)).await;
    attempt_aged(&pool, retention - Duration::minutes(5)).await;
    attempt_aged(&pool, Duration::minutes(59)).await;
    let db = Database::from_pool(pool.clone());
    let now = OffsetDateTime::now_utc();
    assert_eq!(sales::prune_charge_returns(&db, now).await.unwrap(), 1);
    assert_eq!(attempts(&pool).await, 2);
    let mut tx = as_nobody(&pool).await;
    run(
        &mut tx,
        "SELECT sales_prune_charge_returns(now() + interval '1 day')",
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(attempts(&pool).await, 1, "the one inside the window stays");
}
