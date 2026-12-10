//! The catalog's error type and its mapping to HTTP.
//!
//! Rules that span rows live in the database (migration 0010) and come
//! back as SQLSTATEs or constraint names. They are mapped here, never
//! re-checked in Rust before writing (one guard per rule).

use catalog_domain::CatalogRuleError;
use platform::db::DbError;
use platform::http::AppError;
use uuid::Uuid;

use super::photo_readings::PHOTO_READING_WINDOW;
use crate::reading::ReadingError;
use crate::storage::StorageError;

/// 503 detail when no OpenAI key is configured. The web recognizes this
/// exact text and hides the feature instead of showing an error.
pub const READING_NOT_CONFIGURED: &str = "photo reading is not configured";
const PHOTO_NOT_AN_IMAGE: &str = "photo must be a JPEG, PNG or WebP image";

/// A product would be left without an active variant.
const NO_ACTIVE_VARIANT: &str = "SSVAR";
/// A product with 2+ active variants has one without a label.
const LABEL_REQUIRED: &str = "SSLBL";
const UNIQUE_VIOLATION: &str = "23505";
const RESTRICT_VIOLATION: &str = "23001";
const FOREIGN_KEY_VIOLATION: &str = "23503";

#[derive(Debug, thiserror::Error)]
pub(crate) enum CatalogError {
    #[error("{resource} {id} not found")]
    NotFound { resource: &'static str, id: String },
    #[error(transparent)]
    Rule(#[from] CatalogRuleError),
    #[error("a {resource} with this name already exists")]
    NameTaken { resource: &'static str },
    #[error("{resource} {id} is in use; {hint}")]
    InUse {
        resource: &'static str,
        id: Uuid,
        hint: &'static str,
    },
    #[error(
        "parent category {0} is a subcategory (or no longer exists); categories have two levels"
    )]
    ParentIsSubcategory(Uuid),
    #[error("barcode {code} already belongs to product {product_name:?} ({product_id})")]
    BarcodeTaken {
        code: String,
        product_id: Uuid,
        product_name: String,
    },
    #[error("a product must keep at least one active variant; add or unarchive another one first")]
    LastActiveVariant,
    #[error(
        "a product with 2 or more active variants needs a label on every one; label the existing variant first"
    )]
    LabelRequired,
    #[error("another active variant of this product already has this label (labels ignore case)")]
    LabelTaken,
    #[error("a product has at most 8 photos; delete one first")]
    TooManyPhotos,
    #[error("photo_ids must list each photo of the product exactly once: {0}")]
    PhotoOrder(String),
    #[error("cursor is invalid: pass next_cursor from the previous page")]
    InvalidCursor,
    #[error("limit must be between 1 and 100, got {0}")]
    InvalidLimit(i64),
    #[error("file too large: {0}")]
    FileTooLarge(String),
    #[error("{0}")]
    Upload(String),
    #[error("{PHOTO_NOT_AN_IMAGE}")]
    UnsupportedPhoto,
    #[error("{READING_NOT_CONFIGURED}")]
    ReadingNotConfigured,
    #[error("too many photo readings")]
    TooManyReadings,
    #[error(transparent)]
    Reading(#[from] ReadingError),
    #[error(transparent)]
    Storage(#[from] StorageError),
    #[error(transparent)]
    Db(DbError),
}

pub(crate) type Catalog<T> = Result<T, CatalogError>;

impl CatalogError {
    pub(crate) fn not_found(resource: &'static str, id: impl ToString) -> Self {
        Self::NotFound {
            resource,
            id: id.to_string(),
        }
    }
}

/// Every database error goes through here, including the one `commit`
/// returns: the variant rules are deferred triggers and fire at commit.
impl From<DbError> for CatalogError {
    fn from(error: DbError) -> Self {
        let DbError::Sqlx(sqlx_error) = &error else {
            return Self::Db(error);
        };
        let Some(db) = sqlx_error.as_database_error() else {
            return Self::Db(error);
        };
        match (db.code().as_deref(), db.constraint()) {
            (Some(NO_ACTIVE_VARIANT), _) => Self::LastActiveVariant,
            (Some(LABEL_REQUIRED), _) => Self::LabelRequired,
            (Some(UNIQUE_VIOLATION), Some(name)) => {
                unique_violation(name).unwrap_or(Self::Db(error))
            }
            _ => Self::Db(error),
        }
    }
}

fn unique_violation(constraint: &str) -> Option<CatalogError> {
    let name_taken = |resource| Some(CatalogError::NameTaken { resource });
    match constraint {
        "brands_name_key" => name_taken("brand"),
        "categories_name_key" => name_taken("category at this level"),
        "tags_name_key" => name_taken("tag"),
        "variants_active_label_key" => Some(CatalogError::LabelTaken),
        // Two uploads raced for the last free slot (the product lock makes
        // this rare); the cap itself is the CHECK on position.
        "product_photos_position_key" => Some(CatalogError::TooManyPhotos),
        _ => None,
    }
}

impl From<sqlx::Error> for CatalogError {
    fn from(error: sqlx::Error) -> Self {
        DbError::from(error).into()
    }
}

/// Is `error` the named foreign key refusing a delete (RESTRICT) or an insert?
pub(crate) fn is_foreign_key(error: &sqlx::Error, constraint: &str) -> bool {
    error.as_database_error().is_some_and(|db| {
        matches!(
            db.code().as_deref(),
            Some(RESTRICT_VIOLATION | FOREIGN_KEY_VIOLATION)
        ) && db.constraint() == Some(constraint)
    })
}

/// Is `error` a delete refused by any RESTRICT foreign key?
pub(crate) fn is_restrict(error: &sqlx::Error) -> bool {
    error
        .as_database_error()
        .is_some_and(|db| db.code().as_deref() == Some(RESTRICT_VIOLATION))
}

impl From<CatalogError> for AppError {
    fn from(error: CatalogError) -> Self {
        match error {
            CatalogError::NotFound { resource, id } => Self::NotFound { resource, id },
            CatalogError::Rule(_)
            | CatalogError::ParentIsSubcategory(_)
            | CatalogError::LabelRequired
            | CatalogError::PhotoOrder(_)
            | CatalogError::InvalidCursor
            | CatalogError::InvalidLimit(_)
            | CatalogError::Upload(_) => Self::Validation(error.to_string()),
            CatalogError::NameTaken { .. }
            | CatalogError::InUse { .. }
            | CatalogError::BarcodeTaken { .. }
            | CatalogError::LastActiveVariant
            | CatalogError::LabelTaken
            | CatalogError::TooManyPhotos => Self::Conflict(error.to_string()),
            CatalogError::FileTooLarge(_) => Self::PayloadTooLarge(error.to_string()),
            CatalogError::UnsupportedPhoto => Self::UnsupportedMediaType(PHOTO_NOT_AN_IMAGE),
            CatalogError::ReadingNotConfigured => Self::ServiceUnavailable(READING_NOT_CONFIGURED),
            CatalogError::TooManyReadings => Self::TooManyRequests {
                retry_after_secs: PHOTO_READING_WINDOW.as_secs(),
            },
            CatalogError::Reading(reading) => Self::BadGateway(reading.to_string()),
            CatalogError::Storage(storage) => Self::Internal(storage.to_string()),
            CatalogError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}
