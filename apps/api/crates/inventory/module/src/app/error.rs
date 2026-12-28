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
/// Transfer already completed.
const TRANSFER_STATE: &str = "SSTRF";
/// Completing with units in transit and no `missing`.
const TRANSFER_MISSING: &str = "SSTRM";
/// Count already closed (scan or close).
const COUNT_STATE: &str = "SSCNT";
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
    /// The database refused a stock, store, transfer or count change
    /// (SSSTA / SSUNT / SSTRF / SSCNT); its
    /// message is ours (a RAISE in the migration) and names the row.
    #[error("{0}")]
    StateConflict(String),
    /// `action`: "written off", "transferred".
    #[error("unit {code} can't be {action}: {why}")]
    UnitUnavailable {
        code: String,
        action: &'static str,
        why: String,
    },
    #[error("unit {0} can't be received: it is not part of this transfer")]
    NotInTransfer(String),
    /// The transfer is visible (origin) but receiving and completing
    /// belong to the destination's people.
    #[error("only people of the destination store {0} can receive or complete this transfer")]
    NotDestination(String),
    #[error("store {store} already has an open count {count}; close it first")]
    CountOpen { store: String, count: uuid::Uuid },
    #[error("idempotency key {0} was already used by another request")]
    KeyReused(uuid::Uuid),
    /// Another request took the key, and the caller can see what it made
    /// (`made`: "entry", "transfer", "write-off", "count"). Never says what
    /// differs: a cost may be it. The web reads the id.
    #[error("idempotency key {key} was already used by another request, which made {made} {id}")]
    KeyMade {
        key: uuid::Uuid,
        made: &'static str,
        id: uuid::Uuid,
    },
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
            (Some(TRANSFER_MISSING), _) => Self::Invalid(db.message().to_owned()),
            (Some(STORE_STATE | UNIT_TRANSITION | TRANSFER_STATE | COUNT_STATE), _) => {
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
            | InventoryError::NotInTransfer(_)
            | InventoryError::CountOpen { .. }
            | InventoryError::KeyReused(_)
            | InventoryError::KeyMade { .. } => Self::Conflict(error.to_string()),
            InventoryError::Outranked(message) => Self::Refused(message),
            InventoryError::NotDestination(_) => Self::Refused(error.to_string()),
            InventoryError::Internal(cause) => Self::Internal(cause),
            InventoryError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}
