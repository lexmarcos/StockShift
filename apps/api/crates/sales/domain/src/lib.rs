//! Sales rules with no I/O: money arithmetic of a sale (subtotal, discount,
//! total, payments, refunds, profit), payment methods, the sale status, and
//! what a valid customer is. Each rule is at least as strict as the matching
//! table CHECK or trigger (migrations 0020–0022); tests in the sales module
//! run these values through the database.

mod customer;
mod money;
mod payment;
mod status;

pub use customer::{CustomerName, MAX_CUSTOMER_NAME_CHARS, Phone, parse_note};
pub use money::{Discount, MAX_PERCENT_BASIS_POINTS, PercentBasisPoints, SaleTotals, profit_cents};
pub use payment::{
    MAX_PAYMENTS, Payment, PaymentMethod, RawPayment, parse_payments, parse_refunds,
    settle_payments, settle_refunds,
};
pub use status::{SaleAlreadyCancelled, SaleStatus};

use catalog_domain::CatalogRuleError;

/// Every sales input rule violation. Messages name the field, the expected
/// shape and the offending value.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum SalesRuleError {
    #[error(transparent)]
    Text(#[from] CatalogRuleError),
    #[error(
        "phone {0:?} is invalid: expected a Brazilian number, area code + 8 digits (landline \
         starting 2-5) or 9 digits (mobile starting with 9), optionally with +55"
    )]
    Phone(String),
    #[error("discount.cents must be >= 0, got {0}")]
    NegativeDiscount(i64),
    #[error("discount.percent must be between 0 and 100 with at most 2 decimals, got {0}")]
    Percent(f64),
    #[error("discount of {discount} cents is more than the subtotal of {subtotal} cents")]
    DiscountOverSubtotal { discount: i64, subtotal: i64 },
    #[error("{field} must have at most {MAX_PAYMENTS} entries, got {count}")]
    TooManyPayments { field: &'static str, count: usize },
    #[error("{field}[{index}].method {value:?} is unknown, expected {expected}")]
    UnknownMethod {
        field: &'static str,
        index: usize,
        value: String,
        expected: &'static str,
    },
    #[error("{field}[{index}].amount_cents must be > 0, got {value}")]
    NonPositiveAmount {
        field: &'static str,
        index: usize,
        value: i64,
    },
    #[error("fiado is not available yet: pay with cash, pix, debit_card or credit_card")]
    FiadoNotYet,
    #[error("payments add up to {paid} cents but the total is {total} cents")]
    PaymentsMismatch { paid: i64, total: i64 },
    #[error("refunds add up to {refunded} cents but {received} cents were received")]
    RefundsMismatch { refunded: i64, received: i64 },
    #[error("amounts overflow: {0}")]
    Overflow(String),
}
