//! Use cases. Each takes its dependencies explicitly; HTTP lives in `http`.

mod change_password;
pub(crate) mod logo;
pub(crate) mod manage;
pub(crate) mod roles;
pub(crate) mod settings;
pub(crate) mod users;
pub(crate) mod views;

use std::fmt;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

use identity_domain::{Email, IdentityRuleError, Name};
use kernel::{Clock, TenantId, UserId};
use platform::auth::AuthContext;
use platform::auth::password::{PasswordError, PasswordHasher, PasswordPolicyError, RawPassword};
use platform::auth::permission::Permission;
use platform::auth::session_token::{SessionToken, TokenError};
use platform::auth::store::{
    AuthStore, NewAccount, PrunedAttempts, SignupError as StoreSignupError,
};
use platform::db::{Database, DbError, TenantTx};
use platform::http::AppError;
use time::OffsetDateTime;

pub(crate) use change_password::{ChangePasswordInput, change_password};

/// Failed logins are counted over this window.
pub const LOGIN_WINDOW: Duration = Duration::from_secs(15 * 60);
/// Per email: stops guessing one account's password. Reset by a success.
pub const MAX_FAILURES_PER_EMAIL: i32 = 5;
/// Per IP: stops one client spraying a common password over many emails.
pub const MAX_FAILURES_PER_IP: i32 = 50;

/// Signup attempts are counted over this window.
pub const SIGNUP_WINDOW: Duration = Duration::from_secs(60 * 60);
/// Per IP, every attempt that reaches the use case counts (422, 409 and 503
/// too): stops bulk company creation and argon2 CPU burn from one client,
/// while leaving room for typos and a few people behind one NAT.
pub const MAX_SIGNUPS_PER_IP: i32 = 10;

/// Login and signup attempts older than this are deleted. A day keeps recent
/// abuse visible for investigation; the limits only need their window.
pub const ATTEMPT_RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

// Pruning inside a window would silently reset its limit.
const _: () = assert!(
    ATTEMPT_RETENTION.as_secs() > LOGIN_WINDOW.as_secs()
        && ATTEMPT_RETENTION.as_secs() > SIGNUP_WINDOW.as_secs()
);

/// What the identity use cases need. Built once in the server's `AppState`.
#[derive(Clone)]
pub struct IdentityDeps {
    pub store: AuthStore,
    pub hasher: PasswordHasher,
    pub db: Database,
    pub clock: Arc<dyn Clock>,
}

impl fmt::Debug for IdentityDeps {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IdentityDeps").finish_non_exhaustive()
    }
}

pub(crate) struct SignupInput {
    pub company_name: String,
    pub display_name: String,
    pub email: String,
    pub password: RawPassword,
    pub ip: std::net::IpAddr,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum SignupError {
    #[error("too many signups from this address")]
    TooManyAttempts,
    #[error(transparent)]
    Rule(#[from] IdentityRuleError),
    #[error(transparent)]
    Password(#[from] PasswordPolicyError),
    #[error("email already registered")]
    EmailTaken,
    #[error(transparent)]
    Hashing(#[from] PasswordError),
    #[error(transparent)]
    Token(#[from] TokenError),
    #[error(transparent)]
    Db(#[from] DbError),
}

/// Creates a company with its owner and returns the owner's first session.
///
/// The attempt is claimed first, before validation and hashing: a client
/// over the limit costs one query, never an argon2 hash.
pub(crate) async fn signup(
    deps: &IdentityDeps,
    input: SignupInput,
) -> Result<SessionToken, SignupError> {
    let since = deps.clock.now() - SIGNUP_WINDOW;
    if !deps
        .store
        .claim_signup_attempt(input.ip, since, MAX_SIGNUPS_PER_IP)
        .await?
    {
        return Err(SignupError::TooManyAttempts);
    }
    create_account(deps, input).await
}

async fn create_account(
    deps: &IdentityDeps,
    input: SignupInput,
) -> Result<SessionToken, SignupError> {
    let company_name = Name::parse("company_name", &input.company_name)?;
    let display_name = Name::parse("display_name", &input.display_name)?;
    let email = Email::parse(&input.email)?;
    let password = input.password.into_password()?;

    let password_hash = deps.hasher.hash(&password).await?;
    let token = SessionToken::generate()?;
    let account = NewAccount {
        tenant_id: TenantId::generate(),
        company_name: company_name.as_str(),
        user_id: UserId::generate(),
        email: email.as_str(),
        display_name: display_name.as_str(),
        password_hash: &password_hash,
    };
    match deps
        .store
        .signup(account, &token.hash(), deps.clock.now())
        .await
    {
        Ok(()) => Ok(token),
        Err(StoreSignupError::EmailTaken) => Err(SignupError::EmailTaken),
        Err(StoreSignupError::Db(error)) => Err(SignupError::Db(error)),
    }
}

/// Deletes login and signup attempts older than [`ATTEMPT_RETENTION`]. Run
/// periodically by the server; the tables would otherwise grow forever.
///
/// ```ignore
/// let pruned = identity::prune_attempts(&deps).await?;
/// ```
pub async fn prune_attempts(deps: &IdentityDeps) -> Result<PrunedAttempts, DbError> {
    let before = deps.clock.now() - ATTEMPT_RETENTION;
    deps.store.prune_attempts(before).await
}

pub(crate) struct LoginInput {
    pub email: String,
    pub password: RawPassword,
    pub ip: IpAddr,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum LoginError {
    /// Every rejection cause looks the same to the client.
    #[error("invalid email or password")]
    InvalidCredentials,
    #[error("too many failed logins")]
    TooManyAttempts,
    #[error(transparent)]
    Hashing(#[from] PasswordError),
    #[error(transparent)]
    Token(#[from] TokenError),
    #[error(transparent)]
    Db(#[from] DbError),
}

/// Checks the limits, then the password, then opens a session.
///
/// Unknown email, wrong password and disabled account all spend one argon2
/// verification and record a failure, so neither the response nor its
/// timing tells them apart. A malformed email can't match any account and is
/// rejected without touching the database.
pub(crate) async fn login(
    deps: &IdentityDeps,
    input: LoginInput,
) -> Result<SessionToken, LoginError> {
    let Ok(email) = Email::parse(&input.email) else {
        return Err(LoginError::InvalidCredentials);
    };
    let now = deps.clock.now();
    if over_failure_limit(deps, email.as_str(), input.ip, now).await? {
        return Err(LoginError::TooManyAttempts);
    }

    let fail = || async {
        deps.store
            .record_login_attempt(email.as_str(), input.ip, false)
            .await?;
        Err::<SessionToken, _>(LoginError::InvalidCredentials)
    };
    // Outside the policy: no stored password can match. Not hashed, so a
    // huge body can't buy CPU time.
    let Ok(password) = input.password.into_password() else {
        return fail().await;
    };
    let record = deps.store.find_login(email.as_str()).await?;
    let matches = deps
        .hasher
        .verify(&password, record.as_ref().map(|r| &r.password_hash))
        .await?;
    let Some(record) = record.filter(|record| matches && record.active) else {
        return fail().await;
    };

    let token = SessionToken::generate()?;
    if !deps
        .store
        .open_session(record.user_id, &record.password_hash, &token.hash(), now)
        .await?
    {
        return fail().await; // disabled or reset between the check and the insert
    }
    deps.store
        .record_login_attempt(email.as_str(), input.ip, true)
        .await?;
    Ok(token)
}

/// One failure budget per email and per IP, shared by login and password
/// change, checked before any hashing.
async fn over_failure_limit(
    deps: &IdentityDeps,
    email: &str,
    ip: IpAddr,
    now: OffsetDateTime,
) -> Result<bool, DbError> {
    let failures = deps
        .store
        .login_failures(email, ip, now - LOGIN_WINDOW)
        .await?;
    Ok(failures.by_email >= MAX_FAILURES_PER_EMAIL || failures.by_ip >= MAX_FAILURES_PER_IP)
}

#[derive(Debug)]
pub(crate) struct Me {
    pub context: AuthContext,
    pub email: String,
    pub display_name: String,
    pub company_name: String,
}

impl Me {
    pub fn permissions(&self) -> Vec<Permission> {
        self.context.permissions().collect()
    }
}

pub(crate) async fn me(deps: &IdentityDeps, context: AuthContext) -> Result<Me, DbError> {
    let mut tx = TenantTx::begin(&deps.db, &context).await?;
    let (email, display_name, company_name): (String, String, String) = sqlx::query_as(
        "SELECT u.email, u.display_name, t.name
         FROM users u JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id = $1",
    )
    .bind(context.user_id().as_uuid())
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(Me {
        context,
        email,
        display_name,
        company_name,
    })
}

impl From<SignupError> for AppError {
    fn from(error: SignupError) -> Self {
        match error {
            SignupError::TooManyAttempts => Self::TooManyRequests {
                retry_after_secs: SIGNUP_WINDOW.as_secs(),
            },
            SignupError::Rule(rule) => Self::Validation(rule.to_string()),
            SignupError::Password(policy) => Self::Validation(policy.to_string()),
            SignupError::EmailTaken => Self::Conflict("email already registered".to_owned()),
            SignupError::Hashing(hashing) => hashing_error(hashing),
            SignupError::Token(token) => Self::Internal(token.to_string()),
            SignupError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}

impl From<LoginError> for AppError {
    fn from(error: LoginError) -> Self {
        match error {
            LoginError::InvalidCredentials => Self::InvalidCredentials,
            LoginError::TooManyAttempts => Self::TooManyRequests {
                retry_after_secs: LOGIN_WINDOW.as_secs(),
            },
            LoginError::Hashing(hashing) => hashing_error(hashing),
            LoginError::Token(token) => Self::Internal(token.to_string()),
            LoginError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}

fn hashing_error(error: PasswordError) -> AppError {
    match error {
        PasswordError::Busy { .. } => AppError::ServiceUnavailable("server busy, retry shortly"),
        other => AppError::Internal(other.to_string()),
    }
}
