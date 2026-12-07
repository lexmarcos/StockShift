//! A logged-in user replaces their own password (also how a temporary
//! password is replaced on first login).

use std::net::IpAddr;

use platform::auth::AuthContext;
use platform::auth::password::{
    Password, PasswordError, PasswordHash, PasswordPolicyError, RawPassword,
};
use platform::auth::session_token::TokenHash;
use platform::auth::store::PasswordChange;
use platform::db::{DbError, TenantTx};
use platform::http::AppError;

use super::{IdentityDeps, LOGIN_WINDOW, hashing_error, over_failure_limit};

pub(crate) struct ChangePasswordInput {
    pub context: AuthContext,
    /// The caller's own session: it survives, every other one is revoked.
    pub session: TokenHash,
    pub current_password: RawPassword,
    pub new_password: RawPassword,
    pub ip: IpAddr,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum ChangePasswordError {
    #[error("session is no longer valid")]
    SessionGone,
    #[error("too many failed attempts")]
    TooManyAttempts,
    /// Fixed text: names the field, never what was sent.
    #[error("current_password is incorrect")]
    WrongCurrentPassword,
    #[error("new_password: {0}")]
    Policy(PasswordPolicyError),
    #[error("new_password must differ from current_password")]
    Unchanged,
    #[error("the password was changed by another request; reload and try again")]
    Concurrent,
    #[error(transparent)]
    Hashing(#[from] PasswordError),
    #[error(transparent)]
    Db(#[from] DbError),
}

type Outcome<T> = Result<T, ChangePasswordError>;

/// Verifies the current password, stores the new one, clears a pending
/// change and ends the user's other sessions.
///
/// A wrong current password counts as a failed login for the user's email
/// (shared budget with `/auth/login`), so a stolen session can't be used to
/// guess the password any faster than the login form allows. A success
/// proves the password like a login does, so it resets that counter.
pub(crate) async fn change_password(
    deps: &IdentityDeps,
    input: ChangePasswordInput,
) -> Outcome<()> {
    let email = own_email(deps, &input.context).await?;
    if over_failure_limit(deps, &email, input.ip, deps.clock.now()).await? {
        return Err(ChangePasswordError::TooManyAttempts);
    }
    let new_password = input
        .new_password
        .into_password()
        .map_err(ChangePasswordError::Policy)?;
    // Outside the policy: can't be the stored password. Not hashed, still counted.
    let Ok(current) = input.current_password.into_password() else {
        return reject_current(deps, &email, input.ip).await;
    };
    if current.is_same_as(&new_password) {
        return Err(ChangePasswordError::Unchanged);
    }
    let Some(stored) = verified_hash(deps, &email, &current).await? else {
        return reject_current(deps, &email, input.ip).await;
    };
    let new_hash = deps.hasher.hash(&new_password).await?;
    replace_hash(deps, &input.session, &stored, &new_hash).await?;
    deps.store
        .record_login_attempt(&email, input.ip, true)
        .await?;
    Ok(())
}

/// The caller's normalized email, read through RLS like `me`.
async fn own_email(deps: &IdentityDeps, context: &AuthContext) -> Outcome<String> {
    let mut tx = TenantTx::begin(&deps.db, context).await?;
    let row: Option<(String,)> = sqlx::query_as("SELECT email FROM users WHERE id = $1")
        .bind(context.user_id().as_uuid())
        .fetch_optional(tx.conn())
        .await
        .map_err(DbError::from)?;
    tx.commit().await?;
    row.map(|(email,)| email)
        .ok_or(ChangePasswordError::SessionGone)
}

/// The stored hash when `current` matches it; `None` when it doesn't.
async fn verified_hash(
    deps: &IdentityDeps,
    email: &str,
    current: &Password,
) -> Outcome<Option<PasswordHash>> {
    let Some(record) = deps.store.find_login(email).await? else {
        return Err(ChangePasswordError::SessionGone);
    };
    let matches = deps
        .hasher
        .verify(current, Some(&record.password_hash))
        .await?;
    Ok(matches.then_some(record.password_hash))
}

async fn reject_current(deps: &IdentityDeps, email: &str, ip: IpAddr) -> Outcome<()> {
    deps.store.record_login_attempt(email, ip, false).await?;
    Err(ChangePasswordError::WrongCurrentPassword)
}

async fn replace_hash(
    deps: &IdentityDeps,
    session: &TokenHash,
    expected: &PasswordHash,
    new: &PasswordHash,
) -> Outcome<()> {
    match deps.store.change_password(session, expected, new).await? {
        PasswordChange::Changed => Ok(()),
        PasswordChange::StaleHash => Err(ChangePasswordError::Concurrent),
        PasswordChange::SessionGone => Err(ChangePasswordError::SessionGone),
    }
}

impl From<ChangePasswordError> for AppError {
    fn from(error: ChangePasswordError) -> Self {
        match error {
            ChangePasswordError::SessionGone => Self::Unauthorized,
            ChangePasswordError::TooManyAttempts => Self::TooManyRequests {
                retry_after_secs: LOGIN_WINDOW.as_secs(),
            },
            ChangePasswordError::WrongCurrentPassword
            | ChangePasswordError::Policy(_)
            | ChangePasswordError::Unchanged => Self::Validation(error.to_string()),
            ChangePasswordError::Concurrent => Self::Conflict(error.to_string()),
            ChangePasswordError::Hashing(hashing) => hashing_error(hashing),
            ChangePasswordError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}
