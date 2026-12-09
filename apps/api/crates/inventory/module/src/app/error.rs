//! The inventory's error type and its mapping to HTTP.
//!
//! Rules live in the database (migrations 0013–0014) and come back as
//! SQLSTATEs or constraint names; they are mapped here, never re-checked in
//! Rust before writing (one guard per rule).

use catalog::CatalogLookupError;
use inventory_domain::InventoryRuleError;
use platform::db::DbError;
use platform::http::AppError;

/// Membership change on a user who outranks the actor (identity, 0006).
const ESCALATION: &str = "SSESC";
/// Store archived, or archiving a store that still has stock.
const STORE_STATE: &str = "SSSTA";
/// Unit status change outside the life cycle.
const UNIT_TRANSITION: &str = "SSUNT";
const UNIQUE_VIOLATION: &str = "23505";

#[derive(Debug, thiserror::Error)]
pub(crate) enum InventoryError {
    #[error("{resource} {id} not found")]
    NotFound { resource: &'static str, id: String },
    #[error(transparent)]
    Rule(#[from] InventoryRuleError),
    #[error("{0}")]
    Invalid(String),
    #[error("a store with this name already exists (names ignore case)")]
    StoreNameTaken,
    /// The database refused a stock or store change (SSSTA / SSUNT); its
    /// message is ours (a RAISE in the migration) and names the row.
    #[error("{0}")]
    StateConflict(String),
    #[error("unit {code} can't be written off: {why}")]
    UnitUnavailable { code: String, why: String },
    #[error("idempotency key {0} was already used by another request")]
    KeyReused(uuid::Uuid),
    #[error("{0}")]
    Outranked(String),
    #[error("{0}")]
    Internal(String),
    #[error(transparent)]
    Db(DbError),
}

pub(crate) type Inventory<T> = Result<T, InventoryError>;

impl InventoryError {
    pub(crate) fn not_found(resource: &'static str, id: impl ToString) -> Self {
        Self::NotFound {
            resource,
            id: id.to_string(),
        }
    }
}

/// Every database error goes through here, including the one `commit`
/// returns (the size rules are deferred triggers).
impl From<DbError> for InventoryError {
    fn from(error: DbError) -> Self {
        let DbError::Sqlx(sqlx_error) = &error else {
            return Self::Db(error);
        };
        let Some(db) = sqlx_error.as_database_error() else {
            return Self::Db(error);
        };
        match (db.code().as_deref(), db.constraint()) {
            (Some(ESCALATION), _) => Self::Outranked(db.message().to_owned()),
            (Some(STORE_STATE | UNIT_TRANSITION), _) => {
                Self::StateConflict(db.message().to_owned())
            }
            (Some(UNIQUE_VIOLATION), Some("stores_name_key")) => Self::StoreNameTaken,
            _ => Self::Db(error),
        }
    }
}

impl From<sqlx::Error> for InventoryError {
    fn from(error: sqlx::Error) -> Self {
        DbError::from(error).into()
    }
}

impl From<CatalogLookupError> for InventoryError {
    fn from(error: CatalogLookupError) -> Self {
        match error {
            CatalogLookupError::InvalidSearch(message) => Self::Invalid(message),
            CatalogLookupError::Db(db) => db.into(),
        }
    }
}

impl From<InventoryError> for AppError {
    fn from(error: InventoryError) -> Self {
        match error {
            InventoryError::NotFound { resource, id } => Self::NotFound { resource, id },
            InventoryError::Rule(_) | InventoryError::Invalid(_) => {
                Self::Validation(error.to_string())
            }
            InventoryError::StoreNameTaken
            | InventoryError::StateConflict(_)
            | InventoryError::UnitUnavailable { .. }
            | InventoryError::KeyReused(_) => Self::Conflict(error.to_string()),
            InventoryError::Outranked(message) => Self::Refused(message),
            InventoryError::Internal(cause) => Self::Internal(cause),
            InventoryError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}
