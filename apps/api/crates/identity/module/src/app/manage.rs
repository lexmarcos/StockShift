//! Errors and input parsing shared by user and role management.
//!
//! The rules themselves (no privilege escalation, last active owner, owner
//! role immutable, default roles kept) live in the database (migration 0006)
//! and come back as project SQLSTATEs. They are mapped here, never
//! re-checked in Rust: one guard per rule, so a test that removes it fails.

use std::collections::BTreeSet;

use identity_domain::IdentityRuleError;
use platform::auth::password::PasswordError;
use platform::auth::permission::Permission;
use platform::db::DbError;
use platform::http::AppError;
use uuid::Uuid;

use super::hashing_error;

/// Would escalate privileges (grant/revoke/edit beyond what the actor holds).
const ESCALATION: &str = "SSESC";
/// The company would be left without an active owner.
const LAST_OWNER: &str = "SSOWN";
/// The owner role is immutable; default roles can't be deleted.
const PROTECTED_ROLE: &str = "SSROL";
const UNIQUE_VIOLATION: &str = "23505";
const EMAIL_UNIQUE: &str = "users_email_key";
const ROLE_NAME_UNIQUE: &str = "roles_tenant_id_name_key";

#[derive(Debug, thiserror::Error)]
pub(crate) enum ManageError {
    #[error("{resource} {id} not found")]
    NotFound { resource: &'static str, id: Uuid },
    #[error(transparent)]
    Rule(#[from] IdentityRuleError),
    #[error("unknown permission {0:?}, expected one of: {catalog}", catalog = catalog_codes())]
    UnknownPermission(String),
    #[error("email already registered")]
    EmailTaken,
    #[error("a role with this name already exists in the company")]
    RoleNameTaken,
    #[error("role {0} is assigned to users; unassign it first")]
    RoleInUse(Uuid),
    /// A self-rule: managers can't lock themselves out or bypass
    /// `/auth/password` through the management routes.
    #[error("{0}")]
    SelfAction(&'static str),
    #[error("{0}")]
    Escalation(String),
    #[error("{0}")]
    Protected(String),
    #[error(transparent)]
    Hashing(#[from] PasswordError),
    #[error(transparent)]
    Db(DbError),
}

pub(crate) type Managed<T> = Result<T, ManageError>;

/// Every database error goes through here, including the one `commit`
/// returns: the last-owner rule is a deferred trigger and fires at commit.
impl From<DbError> for ManageError {
    fn from(error: DbError) -> Self {
        let DbError::Sqlx(sqlx_error) = &error else {
            return Self::Db(error);
        };
        let Some(db) = sqlx_error.as_database_error() else {
            return Self::Db(error);
        };
        let message = db.message().to_owned();
        match (db.code().as_deref(), db.constraint()) {
            (Some(ESCALATION), _) => Self::Escalation(message),
            (Some(LAST_OWNER | PROTECTED_ROLE), _) => Self::Protected(message),
            (Some(UNIQUE_VIOLATION), Some(EMAIL_UNIQUE)) => Self::EmailTaken,
            (Some(UNIQUE_VIOLATION), Some(ROLE_NAME_UNIQUE)) => Self::RoleNameTaken,
            _ => Self::Db(error),
        }
    }
}

impl From<sqlx::Error> for ManageError {
    fn from(error: sqlx::Error) -> Self {
        DbError::from(error).into()
    }
}

impl From<ManageError> for AppError {
    fn from(error: ManageError) -> Self {
        match error {
            ManageError::NotFound { resource, id } => Self::NotFound {
                resource,
                id: id.to_string(),
            },
            ManageError::Rule(_) | ManageError::UnknownPermission(_) => {
                Self::Validation(error.to_string())
            }
            ManageError::EmailTaken
            | ManageError::RoleNameTaken
            | ManageError::RoleInUse(_)
            | ManageError::SelfAction(_)
            | ManageError::Protected(_) => Self::Conflict(error.to_string()),
            ManageError::Escalation(message) => Self::Refused(message),
            ManageError::Hashing(hashing) => hashing_error(hashing),
            ManageError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}

fn catalog_codes() -> String {
    let codes: Vec<&str> = Permission::ALL.iter().map(|p| p.code()).collect();
    codes.join(", ")
}

/// Request permission codes → catalog entries, deduplicated. Unknown codes
/// are a 422 naming the code (never a silent drop: the caller asked for it).
///
/// ```ignore
/// let wanted = parse_permissions(&["users.manage".to_owned()])?;
/// ```
pub(crate) fn parse_permissions(codes: &[String]) -> Managed<BTreeSet<Permission>> {
    codes
        .iter()
        .map(|code| {
            Permission::from_code(code).ok_or_else(|| ManageError::UnknownPermission(code.clone()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn code_strategy() -> impl Strategy<Value = String> {
        let known: Vec<String> = Permission::ALL
            .iter()
            .map(|p| p.code().to_owned())
            .collect();
        prop_oneof![
            proptest::sample::select(known),
            "[a-z_.]{0,16}",
            "\\PC{0,8}",
            Just("USERS.MANAGE".to_owned()),
            Just(" users.manage".to_owned()),
        ]
    }

    proptest! {
        /// Accepted iff every code is in the catalog, exactly as spelled;
        /// the result is the set of those codes.
        #[test]
        fn permissions_parse_iff_every_code_is_in_the_catalog(
            codes in proptest::collection::vec(code_strategy(), 0..6)
        ) {
            let all_known = codes.iter().all(|c| Permission::ALL.iter().any(|p| p.code() == c));
            match parse_permissions(&codes) {
                Ok(parsed) => {
                    prop_assert!(all_known);
                    let expected: BTreeSet<&str> = codes.iter().map(String::as_str).collect();
                    let got: BTreeSet<&str> = parsed.iter().map(|p| p.code()).collect();
                    prop_assert_eq!(got, expected);
                }
                Err(ManageError::UnknownPermission(code)) => {
                    prop_assert!(!all_known);
                    prop_assert!(Permission::from_code(&code).is_none());
                }
                Err(other) => prop_assert!(false, "unexpected error {other}"),
            }
        }
    }
}
