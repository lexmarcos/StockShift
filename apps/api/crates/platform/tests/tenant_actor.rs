//! TenantTx names the acting user (`app.user_id`) for the identity escalation
//! triggers (migration 0006), and like `app.tenant_id` it must not outlive
//! the transaction.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::{TenantId, UserId};
use platform::auth::AuthContext;
use platform::db::{Database, TenantTx};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

const ACTOR_SETTING: &str = "SELECT nullif(current_setting('app.user_id', true), '')::uuid";

// One-connection pool: the follow-up query runs on the connection the
// transaction used, so a leak would show.
#[sqlx::test(migrations = "../../migrations")]
async fn tenant_tx_names_the_actor_only_inside_the_transaction(
    pool_options: PgPoolOptions,
    connect_options: PgConnectOptions,
) {
    let pool = pool_options
        .max_connections(1)
        .connect_with(connect_options)
        .await
        .unwrap();
    let user = UserId::generate();
    let auth = AuthContext::for_tests(TenantId::generate(), user);
    let db = Database::from_pool(pool.clone());

    let mut tx = TenantTx::begin(&db, &auth).await.unwrap();
    let (inside,): (Option<uuid::Uuid>,) = sqlx::query_as(ACTOR_SETTING)
        .fetch_one(tx.conn())
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let (after,): (Option<uuid::Uuid>,) = sqlx::query_as(ACTOR_SETTING)
        .fetch_one(&pool)
        .await
        .unwrap();

    assert_eq!(inside, Some(user.as_uuid()));
    assert_eq!(after, None);
}
