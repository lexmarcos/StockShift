//! The sales error type and its mapping to HTTP.
//!
//! Rules live in the database (migrations 0020–0036) and come back as
//! SQLSTATEs or constraint names; they are mapped here. `sales-domain` gives
//! field-level 422s on input before anything is written.

use catalog::CatalogLookupError;
use inventory::SellingError;
use inventory_domain::{InventoryRuleError, UnitCodeError};
use platform::auth::permission::Permission;
use platform::cursor::InvalidCursor;
use platform::db::DbError;
use platform::http::AppError;
use sales_domain::SalesRuleError;

use super::charge_returns::CHARGE_RETURN_WINDOW;

/// Sale already cancelled, refund without cancellation, a line not sold; an
/// old debt already voided or partly settled.
const SALE_STATE: &str = "SSSAL";
/// A sale that doesn't add up (lines, subtotal, payments, refunds), or an
/// old debt.
const SALE_SUMS: &str = "SSSUM";
/// Selling to an archived customer, or recording what they owed.
const CUSTOMER_ARCHIVED: &str = "SSCUS";
/// A unit change the unit guard refused (inventory's code).
const UNIT_TRANSITION: &str = "SSUNT";
/// Fiado without a customer, or a first due date out of range.
const FIADO_RULE: &str = "SSFIA";
/// A customer payment more than what they owe (names both).
const OVERPAYMENT: &str = "SSPAY";
/// A card charge's change refused, or one that can't pay a sale.
const CHARGE_STATE: &str = "SSCHG";
/// A payment link's change refused.
const LINK_STATE: &str = "SSLNK";
/// 503 detail when charging by link is off, or on for another company. The
/// web recognizes this exact text.
pub const PAYMENT_LINKS_NOT_CONFIGURED: &str = "payment links are not configured";
/// A charge that already paid a sale (the sale checks it first, locked).
const CHARGE_KEY: &str = "sale_payments_charge_key";
/// A second fiado row on one sale (the domain refuses it first).
const ONE_FIADO_KEY: &str = "sale_payments_one_fiado_key";
const UNIQUE_VIOLATION: &str = "23505";
const PHONE_KEY: &str = "customers_phone_key";
/// A second live old debt of one customer in one store.
const LIVE_OLD_DEBT_KEY: &str = "old_debts_one_live_key";

#[derive(Debug, thiserror::Error)]
pub(crate) enum SalesError {
    #[error("{resource} {id} not found")]
    NotFound { resource: &'static str, id: String },
    #[error(transparent)]
    Rule(#[from] SalesRuleError),
    #[error(transparent)]
    UnitRule(#[from] InventoryRuleError),
    /// SSSUM, a bad cursor or search: the message names the value.
    #[error("{0}")]
    Invalid(String),
    #[error("phone {0} already belongs to another customer; search by it to find them")]
    PhoneTaken(String),
    #[error("customer {0} already has an old debt in this store; void it to record another")]
    OldDebtTaken(uuid::Uuid),
    /// SSSAL / SSCUS / SSUNT / SSCHG / SSLNK / a stock change refused: the RAISE names the row.
    #[error("{0}")]
    StateConflict(String),
    #[error("unit {code} can't be sold: {why}")]
    Unavailable { code: String, why: String },
    #[error("card charge {charge} can't pay this sale: {why}")]
    ChargeUnavailable { charge: uuid::Uuid, why: String },
    #[error("{PAYMENT_LINKS_NOT_CONFIGURED}")]
    LinksNotConfigured,
    #[error("too many card charge returns from this address")]
    TooManyReturns,
    #[error("OS random source failed: {0}")]
    Entropy(String),
    /// Asked to order by profit without `costs.view`: the order would tell it.
    #[error("ordering by profit needs costs.view")]
    CostsHidden,
    #[error("idempotency key {0} was already used by another request")]
    KeyReused(uuid::Uuid),
    /// Another request took the key, and the caller can see what it made
    /// (`made`: "sale", "payment", "old debt"). Starts like `KeyReused`,
    /// which web clients from before this say as "nothing recorded, finish
    /// again" and send with a new key; the current one reads the id.
    #[error("idempotency key {key} was already used by another request, which made {made} {id}")]
    KeyMade {
        key: uuid::Uuid,
        made: &'static str,
        id: uuid::Uuid,
    },
    #[error(transparent)]
    Db(DbError),
}

pub(crate) type Sales<T> = Result<T, SalesError>;

impl SalesError {
    pub(crate) fn not_found(resource: &'static str, id: impl ToString) -> Self {
        Self::NotFound {
            resource,
            id: id.to_string(),
        }
    }

    /// A unique violation on the customer's phone becomes a 409 naming it.
    pub(crate) fn phone_taken(error: sqlx::Error, phone: Option<&str>) -> Self {
        match phone {
            Some(phone) if violates(&error, PHONE_KEY) => Self::PhoneTaken(phone.to_owned()),
            _ => error.into(),
        }
    }

    /// A second live old debt in the store becomes a 409 naming the customer.
    pub(crate) fn old_debt_taken(error: sqlx::Error, customer: uuid::Uuid) -> Self {
        if violates(&error, LIVE_OLD_DEBT_KEY) {
            return Self::OldDebtTaken(customer);
        }
        error.into()
    }
}

/// Whether `error` is a duplicate in the unique index `key`.
fn violates(error: &sqlx::Error, key: &str) -> bool {
    error.as_database_error().is_some_and(|db| {
        db.code().as_deref() == Some(UNIQUE_VIOLATION) && db.constraint() == Some(key)
    })
}

/// Every database error goes through here, including the one `commit`
/// returns (the "adds up" rules are deferred triggers).
impl From<DbError> for SalesError {
    fn from(error: DbError) -> Self {
        let DbError::Sqlx(sqlx_error) = &error else {
            return Self::Db(error);
        };
        let Some(db) = sqlx_error.as_database_error() else {
            return Self::Db(error);
        };
        if db.constraint() == Some(ONE_FIADO_KEY) {
            return Self::Invalid("a sale takes at most one fiado payment row".to_owned());
        }
        if db.constraint() == Some(CHARGE_KEY) {
            return Self::StateConflict(
                "a card charge of this sale already paid another".to_owned(),
            );
        }
        match db.code().as_deref() {
            Some(SALE_SUMS | FIADO_RULE | OVERPAYMENT) => Self::Invalid(db.message().to_owned()),
            Some(SALE_STATE | CUSTOMER_ARCHIVED | UNIT_TRANSITION | CHARGE_STATE | LINK_STATE) => {
                Self::StateConflict(db.message().to_owned())
            }
            _ => Self::Db(error),
        }
    }
}

impl From<sqlx::Error> for SalesError {
    fn from(error: sqlx::Error) -> Self {
        DbError::from(error).into()
    }
}

impl From<SellingError> for SalesError {
    fn from(error: SellingError) -> Self {
        match error {
            SellingError::NotFound { resource, id } => Self::NotFound { resource, id },
            SellingError::Unavailable { code, why } => Self::Unavailable { code, why },
            SellingError::Conflict(message) => Self::StateConflict(message),
            SellingError::Db(db) => db.into(),
        }
    }
}

impl From<CatalogLookupError> for SalesError {
    fn from(error: CatalogLookupError) -> Self {
        match error {
            CatalogLookupError::InvalidSearch(message) => Self::Invalid(message),
            CatalogLookupError::Db(db) => db.into(),
        }
    }
}

impl From<UnitCodeError> for SalesError {
    fn from(error: UnitCodeError) -> Self {
        Self::UnitRule(error.into())
    }
}

impl From<InvalidCursor> for SalesError {
    fn from(error: InvalidCursor) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<SalesError> for AppError {
    fn from(error: SalesError) -> Self {
        match error {
            SalesError::NotFound { resource, id } => Self::NotFound { resource, id },
            SalesError::Rule(_) | SalesError::UnitRule(_) | SalesError::Invalid(_) => {
                Self::Validation(error.to_string())
            }
            SalesError::PhoneTaken(_)
            | SalesError::OldDebtTaken(_)
            | SalesError::StateConflict(_)
            | SalesError::Unavailable { .. }
            | SalesError::ChargeUnavailable { .. }
            | SalesError::KeyReused(_)
            | SalesError::KeyMade { .. } => Self::Conflict(error.to_string()),
            SalesError::TooManyReturns => Self::TooManyRequests {
                retry_after_secs: CHARGE_RETURN_WINDOW.as_secs(),
            },
            SalesError::LinksNotConfigured => {
                Self::ServiceUnavailable(PAYMENT_LINKS_NOT_CONFIGURED)
            }
            SalesError::CostsHidden => Self::MissingPermission(Permission::CostsView.code()),
            SalesError::Entropy(_) => Self::Internal(error.to_string()),
            SalesError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}
