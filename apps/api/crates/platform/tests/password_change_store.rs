//! `AuthStore::change_password` and its SQL function (migration 0004). The
//! store runs every call as `stockshift_app`, so these exercise the real
//! privileges; the raw-SQL test switches role itself.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::{TenantId, UserId};
use std::time::Duration;

use platform::auth::password::{HashCost, Password, PasswordHash, PasswordHasher};
use platform::auth::session_token::{SessionToken, TokenHash};
use platform::auth::store::{AuthStore, NewAccount, PasswordChange};
use platform::db::Database;
use sqlx::PgPool;
use time::OffsetDateTime;

/// Real argon2id hashes (cheapest cost) of two different passwords.
struct Hashes {
    old: PasswordHash,
    new: PasswordHash,
}

async fn hashes() -> Hashes {
    let hasher = PasswordHasher::new(HashCost::FAST_FOR_TESTS, 1, Duration::from_secs(5)).unwrap();
    let hash = |plaintext: &str| {
        let password = Password::new(plaintext.to_owned()).unwrap();
        let hasher = hasher.clone();
        async move { hasher.hash(&password).await.unwrap() }
    };
    Hashes {
        old: hash("correct horse battery").await,
        new: hash("a brand new passphrase").await,
    }
}

/// A company whose owner has two live sessions.
struct Owner {
    store: AuthStore,
    here: TokenHash,
    elsewhere: TokenHash,
}

async fn owner(pool: &PgPool, email: &str, password_hash: &PasswordHash) -> Owner {
    let store = AuthStore::new(Database::from_pool(pool.clone()));
    let here = SessionToken::generate().unwrap().hash();
    let elsewhere = SessionToken::generate().unwrap().hash();
    let user_id = UserId::generate();
    let account = NewAccount {
        tenant_id: TenantId::generate(),
        company_name: "Acme",
        user_id,
        email,
        display_name: "Ana",
        password_hash,
    };
    let now = OffsetDateTime::now_utc();
    store.signup(account, &here, now).await.unwrap();
    let opened = store.open_session(user_id, password_hash, &elsewhere, now);
    assert!(opened.await.unwrap());
    Owner {
        store,
        here,
        elsewhere,
    }
}

async fn stored_hash(pool: &PgPool, email: &str) -> String {
    let (phc,): (String,) = sqlx::query_as("SELECT password_hash FROM users WHERE email = $1")
        .bind(email)
        .fetch_one(pool)
        .await
        .unwrap();
    phc
}

#[sqlx::test(migrations = "../../migrations")]
async fn change_replaces_the_hash_clears_the_flag_and_keeps_only_this_session(pool: PgPool) {
    let h = hashes().await;
    let ana = owner(&pool, "ana@acme.test", &h.old).await;
    sqlx::query("UPDATE users SET must_change_password = true")
        .execute(&pool)
        .await
        .unwrap();

    let outcome = ana
        .store
        .change_password(&ana.here, &h.old, &h.new)
        .await
        .unwrap();

    assert_eq!(outcome, PasswordChange::Changed);
    assert_eq!(stored_hash(&pool, "ana@acme.test").await, h.new.as_str());
    let kept = ana.store.resolve_session(&ana.here).await.unwrap().unwrap();
    assert!(!kept.must_change_password());
    assert!(
        ana.store
            .resolve_session(&ana.elsewhere)
            .await
            .unwrap()
            .is_none()
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn change_leaves_other_users_alone(pool: PgPool) {
    let h = hashes().await;
    let ana = owner(&pool, "ana@acme.test", &h.old).await;
    let bia = owner(&pool, "bia@other.test", &h.old).await;

    ana.store
        .change_password(&ana.here, &h.old, &h.new)
        .await
        .unwrap();

    assert_eq!(stored_hash(&pool, "bia@other.test").await, h.old.as_str());
    assert!(
        bia.store
            .resolve_session(&bia.here)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        bia.store
            .resolve_session(&bia.elsewhere)
            .await
            .unwrap()
            .is_some()
    );
}

/// The caller verified the current password against `expected`; if another
/// change landed meanwhile, this one must not overwrite it.
#[sqlx::test(migrations = "../../migrations")]
async fn a_stale_expected_hash_changes_nothing(pool: PgPool) {
    let h = hashes().await;
    let ana = owner(&pool, "ana@acme.test", &h.old).await;

    let outcome = ana
        .store
        .change_password(&ana.here, &h.new, &h.new)
        .await
        .unwrap();

    assert_eq!(outcome, PasswordChange::StaleHash);
    assert_eq!(stored_hash(&pool, "ana@acme.test").await, h.old.as_str());
    assert!(
        ana.store
            .resolve_session(&ana.elsewhere)
            .await
            .unwrap()
            .is_some()
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_dead_session_cannot_change_the_password(pool: PgPool) {
    let h = hashes().await;
    let ana = owner(&pool, "ana@acme.test", &h.old).await;
    ana.store.revoke_session(&ana.here).await.unwrap();

    let outcome = ana
        .store
        .change_password(&ana.here, &h.old, &h.new)
        .await
        .unwrap();

    assert_eq!(outcome, PasswordChange::SessionGone);
    assert_eq!(stored_hash(&pool, "ana@acme.test").await, h.old.as_str());
    assert!(
        ana.store
            .resolve_session(&ana.elsewhere)
            .await
            .unwrap()
            .is_some()
    );
}

/// The argon2id CHECK still holds when the hash arrives through the function.
#[sqlx::test(migrations = "../../migrations")]
async fn the_function_cannot_store_a_plaintext_password(pool: PgPool) {
    let h = hashes().await;
    let ana = owner(&pool, "ana@acme.test", &h.old).await;
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();

    let stored = sqlx::query("SELECT auth_change_password($1, $2, 'correct horse battery')")
        .bind(ana.here.as_bytes().as_slice())
        .bind(h.old.as_str())
        .execute(&mut *tx)
        .await;

    let code = stored
        .unwrap_err()
        .as_database_error()
        .and_then(|db| db.code())
        .map(|code| code.into_owned());
    assert_eq!(code.as_deref(), Some("23514"));
}
