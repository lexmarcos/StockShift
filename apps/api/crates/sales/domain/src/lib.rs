//! Sales rules with no I/O: money arithmetic of a sale (subtotal, discount,
//! total, payments, refunds, profit), payment methods, the sale status,
//! what a valid customer is, fiado (installment plans, late days, how a
//! customer's payment settles their debts), what they owed on paper before
//! the app, the day a late record happened, card charges made in InfinitePay's app and its payment links;
//! and the reports' months and what is running low. Each rule is at least
//! as strict as the matching table CHECK or trigger (migrations 0020–0036);
//! tests in the sales module run these values through the database.

mod allocation;
mod business_date;
mod card_charge;
mod card_installments;
mod charge_return;
mod customer;
mod installments;
mod money;
mod old_debt;
mod payment;
mod payment_link;
mod report_month;
mod restock;
mod status;

pub use allocation::{DueOrder, SettlingOrder, allocate};
pub use business_date::{BusinessDate, MAX_DAYS_BACK};
pub use card_charge::{
    ChargeChangeRefused, ChargeStatus, ChargeTerms, MAX_CHARGE_INSTALLMENTS, MIN_CHARGE_CENTS,
    check_charge_fits,
};
pub use card_installments::{CardInstallments, MAX_CARD_INSTALLMENTS};
pub use charge_return::{ORDER_REF_ENTROPY_BYTES, OrderRef, ReturnCodes};
pub use customer::{CustomerName, MAX_CUSTOMER_NAME_CHARS, Phone, parse_note};
pub use installments::{
    Installment, InstallmentTerms, MAX_FIRST_DUE_MONTHS, MAX_INSTALLMENTS, RawTerms, days_late,
    months_after, plan,
};
pub use money::{Discount, MAX_PERCENT_BASIS_POINTS, PercentBasisPoints, SaleTotals, profit_cents};
pub use old_debt::{
    MAX_DUE_YEARS, MAX_OLD_DEBT_LINES, OldDebt, OldDebtError, OldDebtLine, OldDebtLineKind,
    RawOldDebt, RawOldDebtLine,
};
pub use payment::{
    MAX_PAYMENTS, Payment, PaymentMethod, RawPayment, check_fiado, fiado_of, parse_payments,
    parse_received, parse_refunds, settle_payments, settle_refunds,
};
pub use payment_link::{
    HOLD_MARGIN, LINK_LIFETIME, LinkChangeRefused, MAX_LINK_DESCRIPTION_CHARS, MIN_LINK_CENTS,
    PaymentLinkStatus, check_link_total, link_description, parse_link_method,
};
pub use report_month::ReportMonth;
pub use restock::{MIN_SOLD_TO_RESTOCK, RESTOCK_WINDOW_DAYS, RestockNeed};
pub use status::{SaleAlreadyCancelled, SaleStatus};

use catalog_domain::CatalogRuleError;
use uuid::Uuid;

/// Every sales input rule violation. Messages name the field, the expected
/// shape and the offending value.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum SalesRuleError {
    #[error(transparent)]
    Text(#[from] CatalogRuleError),
    #[error(transparent)]
    OldDebt(#[from] OldDebtError),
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
    #[error("payments has {0} fiado rows; put the whole fiado amount in one")]
    TooManyFiado(usize),
    #[error("payments[{index}].installments is required for fiado: {{count, first_due_on}}")]
    FiadoTerms { index: usize },
    #[error("{field}[{index}].installments only goes with method fiado")]
    TermsWithoutFiado { field: &'static str, index: usize },
    #[error("payments[{index}].installments.count must be 1..{MAX_INSTALLMENTS}, got {value}")]
    InstallmentCount { index: usize, value: i64 },
    #[error(
        "payments[{index}].installments.first_due_on {value:?} is not a date in YYYY-MM-DD form"
    )]
    DueDate { index: usize, value: String },
    #[error(
        "the first installment is due on {first}; it must be between {sold_on} (the sale's date) \
         and {latest}"
    )]
    FirstDueOutOfRange {
        first: String,
        sold_on: String,
        latest: String,
    },
    #[error("{field} {value:?} is not a date in YYYY-MM-DD form")]
    BusinessDate { field: &'static str, value: String },
    #[error(
        "{field} is {value}; it must be between {earliest} ({MAX_DAYS_BACK} days back) and \
         {today} (today)"
    )]
    BusinessDateOutOfRange {
        field: &'static str,
        value: String,
        earliest: String,
        today: String,
    },
    #[error("fiado of {amount} cents can't be split into {count} installments of at least 1 cent")]
    FiadoTooSmall { amount: i64, count: u8 },
    #[error("fiado needs a customer: set customer_id")]
    FiadoNeedsCustomer,
    #[error("method {0:?} is unknown, expected cash, pix, debit_card or credit_card")]
    ReceivedMethod(String),
    #[error("amount_cents must be > 0, got {0}")]
    ReceivedAmount(i64),
    #[error("a payment of {amount} cents is more than the {owed} cents the customer owes")]
    Overpayment { amount: i64, owed: i64 },
    #[error(
        "{0}card_installments is required for a credit_card payment made on another card \
         machine: 1..{MAX_CARD_INSTALLMENTS} (1 = paid at once)"
    )]
    CardInstallmentsMissing(String),
    #[error("{place}card_installments must be 1..{MAX_CARD_INSTALLMENTS}, got {value}")]
    CardInstallmentCount { place: String, value: i64 },
    #[error("{0}card_installments only goes with a credit_card payment without charge_id")]
    StrayCardInstallments(String),
    #[error("payments add up to {paid} cents but the total is {total} cents")]
    PaymentsMismatch { paid: i64, total: i64 },
    #[error("refunds add up to {refunded} cents but {received} cents were received")]
    RefundsMismatch { refunded: i64, received: i64 },
    #[error("method {0:?} can't be charged, expected debit_card or credit_card")]
    ChargeMethod(String),
    #[error("installments must be 1..{most} for {method}, got {value}")]
    ChargeInstallments {
        method: &'static str,
        most: u8,
        value: i64,
    },
    #[error(
        "amount_cents must be >= {least} (at least {MIN_CHARGE_CENTS} per installment, \
         {installments} asked), got {value}"
    )]
    ChargeAmount {
        installments: u8,
        least: i64,
        value: i64,
    },
    #[error("{field}[{index}].charge_id only goes with a debit_card or credit_card payment")]
    ChargeOnOtherRow { field: &'static str, index: usize },
    #[error("payments[{index}].charge_id {charge} is already on another row")]
    ChargeTwice { index: usize, charge: Uuid },
    #[error("payments[{index}] is {row}, but card charge {charge} was {charged}")]
    ChargeMismatch {
        index: usize,
        charge: Uuid,
        charged: String,
        row: String,
    },
    #[error("method {0:?} can't pay a payment link, expected pix or credit_card")]
    LinkMethod(String),
    #[error("a payment link charges at least {MIN_LINK_CENTS} cents, got a total of {0} cents")]
    LinkTotal(i64),
    // The public return's input: no message repeats what was sent.
    #[error("order_ref is malformed: expected a reference made by POST /card-charges")]
    OrderRef,
    #[error("aut is malformed: expected 1..20 letters or digits")]
    ReturnAut,
    #[error(
        "card_brand is malformed: expected 1..30 letters, digits, spaces, hyphens or \
         underscores, or null"
    )]
    ReturnBrand,
    #[error("month {0:?} is not a month in YYYY-MM form")]
    ReportMonth(String),
    #[error("month is {value}; it must be between 2000-01 and {latest} (this month)")]
    ReportMonthOutOfRange { value: String, latest: String },
    #[error("amounts overflow: {0}")]
    Overflow(String),
}
