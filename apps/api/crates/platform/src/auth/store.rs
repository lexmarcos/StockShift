//! The pre-tenant door: the only path to the `auth_*` SECURITY DEFINER
//! functions (migration 0002). Every call runs in a transaction switched to
//! `stockshift_app`, which can execute those functions and touch nothing else
//! in the identity tables, so this door can't be used to read across tenants.

use std::collections::BTreeSet;
use std::net::IpAddr;

use kernel::{TenantId, UserId};
use sqlx::{Postgres, Transaction};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::AuthContext;
use crate::auth::cookie::SESSION_LIFETIME;
use crate::auth::password::PasswordHash;
use crate::auth::permission::Permission;
use crate::auth::session_token::TokenHash;
use crate::db::{Database, DbError, SET_APP_ROLE};

#[derive(Debug, Clone)]
pub struct AuthStore {
    db: Database,
}

type ResolvedRow = (Uuid, Uuid, bool, Vec<String>);

impl AuthStore {
    pub fn new(db: Database) -> Self {
        Self { db }
    }

    /// Who owns this session, or `None` when it's unknown, revoked, expired,
    /// idle too long, or its user is disabled.
    ///
    /// ```ignore
    /// let context = store.resolve_session(&token.hash()).await?;
    /// ```
    pub async fn resolve_session(&self, hash: &TokenHash) -> Result<Option<AuthContext>, DbError> {
        let mut tx = self.begin().await?;
        let row: Option<ResolvedRow> = sqlx::query_as(
            "SELECT user_id, tenant_id, must_change_password, permissions
             FROM auth_resolve_session($1)",
        )
        .bind(hash.as_bytes().as_slice())
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?; // keeps the last_seen_at touch
        Ok(row.map(context_from_row))
    }

    pub async fn revoke_session(&self, hash: &TokenHash) -> Result<(), DbError> {
        let mut tx = self.begin().await?;
        sqlx::query("SELECT auth_revoke_session($1)")
            .bind(hash.as_bytes().as_slice())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Creates the company, its default roles, the owner and their first
    /// session in one transaction. Inputs must already be validated (the
    /// identity module's domain types mirror the table CHECKs).
    pub async fn signup(
        &self,
        account: NewAccount<'_>,
        session: &TokenHash,
        now: OffsetDateTime,
    ) -> Result<(), SignupError> {
        let expires_at = session_expiry(now)?;
        let mut tx = self.begin().await?;
        let result = sqlx::query("SELECT auth_signup($1, $2, $3, $4, $5, $6, $7, $8, $9)")
            .bind(account.tenant_id.as_uuid())
            .bind(account.company_name)
            .bind(account.user_id.as_uuid())
            .bind(account.email)
            .bind(account.display_name)
            .bind(account.password_hash.as_str())
            .bind(Uuid::now_v7())
            .bind(session.as_bytes().as_slice())
            .bind(expires_at)
            .execute(&mut *tx)
            .await;
        match result {
            Err(error) if is_unique_violation(&error, EMAIL_UNIQUE) => Err(SignupError::EmailTaken),
            Err(error) => Err(SignupError::Db(error.into())),
            Ok(_) => Ok(tx.commit().await.map_err(DbError::from)?),
        }
    }

    /// Credentials for a login attempt; `None` for an unknown email.
    pub async fn find_login(&self, email: &str) -> Result<Option<LoginRecord>, DbError> {
        let mut tx = self.begin().await?;
        let row: Option<(Uuid, String, String)> =
            sqlx::query_as("SELECT user_id, password_hash, status FROM auth_find_login($1)")
                .bind(email)
                .fetch_optional(&mut *tx)
                .await?;
        tx.commit().await?;
        row.map(|(user_id, phc, status)| {
            let password_hash =
                PasswordHash::parse(phc).map_err(|error| DbError::Corrupt(error.to_string()))?;
            Ok(LoginRecord {
                user_id: UserId::from_uuid(user_id),
                password_hash,
                active: status == "active",
            })
        })
        .transpose()
    }

    /// Opens a session for an active user whose stored hash is still
    /// `verified`, the one the password was checked against. `Ok(false)`
    /// when the user is missing, disabled or got a new password meanwhile
    /// (the function raises P0002), so a user disabled or reset between the
    /// password check and this call still can't get in (migration 0007).
    ///
    /// ```ignore
    /// let opened = store.open_session(record.user_id, &record.password_hash, &token.hash(), now).await?;
    /// ```
    pub async fn open_session(
        &self,
        user_id: UserId,
        verified: &PasswordHash,
        session: &TokenHash,
        now: OffsetDateTime,
    ) -> Result<bool, DbError> {
        let expires_at = session_expiry(now)?;
        let mut tx = self.begin().await?;
        let result = sqlx::query("SELECT auth_create_session($1, $2, $3, $4, $5)")
            .bind(Uuid::now_v7())
            .bind(user_id.as_uuid())
            .bind(session.as_bytes().as_slice())
            .bind(expires_at)
            .bind(verified.as_str())
            .execute(&mut *tx)
            .await;
        match result {
            Err(error) if sqlstate(&error).as_deref() == Some(NO_DATA_FOUND) => Ok(false),
            Err(error) => Err(error.into()),
            Ok(_) => {
                tx.commit().await?;
                Ok(true)
            }
        }
    }

    pub async fn record_login_attempt(
        &self,
        email: &str,
        ip: IpAddr,
        succeeded: bool,
    ) -> Result<(), DbError> {
        let mut tx = self.begin().await?;
        sqlx::query("SELECT auth_record_login_attempt($1, $2::inet, $3)")
            .bind(email)
            .bind(ip.to_string())
            .bind(succeeded)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Failed logins since `since`: for this email (reset by a success) and
    /// from this IP (never reset).
    pub async fn login_failures(
        &self,
        email: &str,
        ip: IpAddr,
        since: OffsetDateTime,
    ) -> Result<LoginFailures, DbError> {
        let mut tx = self.begin().await?;
        let (by_email, by_ip): (i32, i32) = sqlx::query_as(
            "SELECT email_failures, ip_failures FROM auth_login_failures($1, $2::inet, $3)",
        )
        .bind(email)
        .bind(ip.to_string())
        .bind(since)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(LoginFailures { by_email, by_ip })
    }

    /// Replaces the password of the session's owner, clears a pending
    /// password change and ends every other session of that user, atomically.
    /// `expected` is the hash the current password was verified against: if
    /// another change committed since, nothing happens (`StaleHash`).
    ///
    /// ```ignore
    /// match store.change_password(&token.hash(), &record.password_hash, &new_hash).await? {
    ///     PasswordChange::Changed => {}
    ///     PasswordChange::StaleHash | PasswordChange::SessionGone => {}
    /// }
    /// ```
    pub async fn change_password(
        &self,
        session: &TokenHash,
        expected: &PasswordHash,
        new: &PasswordHash,
    ) -> Result<PasswordChange, DbError> {
        let mut tx = self.begin().await?;
        let result: Result<(bool,), _> = sqlx::query_as("SELECT auth_change_password($1, $2, $3)")
            .bind(session.as_bytes().as_slice())
            .bind(expected.as_str())
            .bind(new.as_str())
            .fetch_one(&mut *tx)
            .await;
        let outcome = match result {
            Err(error) if sqlstate(&error).as_deref() == Some(NO_DATA_FOUND) => {
                return Ok(PasswordChange::SessionGone);
            }
            Err(error) => return Err(error.into()),
            Ok((true,)) => PasswordChange::Changed,
            Ok((false,)) => PasswordChange::StaleHash,
        };
        tx.commit().await?;
        Ok(outcome)
    }

    /// Records a signup attempt from `ip` unless `limit` attempts already
    /// happened after `since`; `false` = refused and not recorded. Atomic per
    /// IP, so concurrent requests can't all slip under the limit.
    ///
    /// ```ignore
    /// if !store.claim_signup_attempt(ip, now - WINDOW, 10).await? { /* 429 */ }
    /// ```
    pub async fn claim_signup_attempt(
        &self,
        ip: IpAddr,
        since: OffsetDateTime,
        limit: i32,
    ) -> Result<bool, DbError> {
        let mut tx = self.begin().await?;
        let (claimed,): (bool,) =
            sqlx::query_as("SELECT auth_claim_signup_attempt($1::inet, $2, $3)")
                .bind(ip.to_string())
                .bind(since)
                .bind(limit)
                .fetch_one(&mut *tx)
                .await?;
        tx.commit().await?;
        Ok(claimed)
    }

    /// Deletes login and signup attempts older than `before`.
    ///
    /// ```ignore
    /// let pruned = store.prune_attempts(now - RETENTION).await?;
    /// ```
    pub async fn prune_attempts(&self, before: OffsetDateTime) -> Result<PrunedAttempts, DbError> {
        let mut tx = self.begin().await?;
        let (login, signup): (i64, i64) =
            sqlx::query_as("SELECT login_deleted, signup_deleted FROM auth_prune_attempts($1)")
                .bind(before)
                .fetch_one(&mut *tx)
                .await?;
        tx.commit().await?;
        Ok(PrunedAttempts { login, signup })
    }

    /// Same role switch as TenantTx, without a tenant: RLS hides every tenant row.
    async fn begin(&self) -> Result<Transaction<'static, Postgres>, DbError> {
        let mut tx = self.db.pool().begin().await?;
        sqlx::query(SET_APP_ROLE).execute(&mut *tx).await?;
        Ok(tx)
    }
}

/// Input of [`AuthStore::signup`]. All text already validated and normalized.
#[derive(Debug)]
pub struct NewAccount<'a> {
    pub tenant_id: TenantId,
    pub company_name: &'a str,
    pub user_id: UserId,
    pub email: &'a str,
    pub display_name: &'a str,
    pub password_hash: &'a PasswordHash,
}

#[derive(Debug, thiserror::Error)]
pub enum SignupError {
    #[error("email already registered")]
    EmailTaken,
    #[error(transparent)]
    Db(#[from] DbError),
}

#[derive(Debug)]
pub struct LoginRecord {
    pub user_id: UserId,
    pub password_hash: PasswordHash,
    pub active: bool,
}

/// Outcome of [`AuthStore::change_password`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasswordChange {
    /// New hash stored, pending change cleared, other sessions revoked.
    Changed,
    /// The stored hash is no longer the one the caller verified against.
    StaleHash,
    /// The session was revoked, expired or its user disabled meanwhile.
    SessionGone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoginFailures {
    pub by_email: i32,
    pub by_ip: i32,
}

/// Rows removed by [`AuthStore::prune_attempts`], per table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PrunedAttempts {
    pub login: i64,
    pub signup: i64,
}

/// `users.email UNIQUE` (migration 0002), Postgres' default constraint name.
const EMAIL_UNIQUE: &str = "users_email_key";
const UNIQUE_VIOLATION: &str = "23505";
const NO_DATA_FOUND: &str = "P0002";

fn sqlstate(error: &sqlx::Error) -> Option<String> {
    error
        .as_database_error()
        .and_then(|db| db.code())
        .map(|code| code.into_owned())
}

fn is_unique_violation(error: &sqlx::Error, constraint: &str) -> bool {
    error.as_database_error().is_some_and(|db| {
        db.code().as_deref() == Some(UNIQUE_VIOLATION) && db.constraint() == Some(constraint)
    })
}

/// The same 30 days as the cookie's Max-Age: one constant feeds both.
fn session_expiry(now: OffsetDateTime) -> Result<OffsetDateTime, DbError> {
    let lifetime = time::Duration::try_from(SESSION_LIFETIME)
        .map_err(|error| DbError::Corrupt(error.to_string()))?;
    now.checked_add(lifetime)
        .ok_or_else(|| DbError::Corrupt(format!("session expiry overflows from {now}")))
}

fn context_from_row((user_id, tenant_id, must_change, codes): ResolvedRow) -> AuthContext {
    AuthContext::new(
        TenantId::from_uuid(tenant_id),
        UserId::from_uuid(user_id),
        known_permissions(&codes),
        must_change,
    )
}

/// Unknown codes (a newer migration than this binary) are dropped, which
/// denies them: fail closed, never panic.
fn known_permissions(codes: &[String]) -> BTreeSet<Permission> {
    codes
        .iter()
        .filter_map(|code| {
            let known = Permission::from_code(code);
            if known.is_none() {
                tracing::warn!(%code, "ignoring unknown permission code from database");
            }
            known
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tests connect as a superuser and the auth_* functions are SECURITY
    /// DEFINER, so behaviour alone can't show the switch happened: ask Postgres.
    #[sqlx::test(migrations = "../../migrations")]
    async fn the_door_runs_as_the_app_role(pool: sqlx::PgPool) {
        let store = AuthStore::new(Database::from_pool(pool));
        let mut tx = store.begin().await.unwrap();

        let (role,): (String,) = sqlx::query_as("SELECT current_user::text")
            .fetch_one(&mut *tx)
            .await
            .unwrap();

        assert_eq!(role, "stockshift_app");
    }
}
