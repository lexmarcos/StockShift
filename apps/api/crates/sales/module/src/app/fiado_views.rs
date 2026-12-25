//! What the fiado routes return (and the fiado part of a sale): installments
//! with what is paid and their state on the API clock's date, customer
//! payments with what they settled, a customer's account and the late list.

use catalog::UserRef;
use inventory::StoreRef;
use serde::Serialize;
use time::{Date, OffsetDateTime};
use utoipa::ToSchema;
use uuid::Uuid;

use super::customer_views::{Customer, CustomerRef};
use super::views::PaymentMethodView;

/// Where an installment stands today (America/Fortaleza, the API's clock).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum InstallmentState {
    /// Not paid in full, due today or later.
    Open,
    /// Not paid in full and its due date has passed.
    Late,
    /// Paid in full.
    Paid,
    /// Its sale was cancelled: nothing more is owed (what was paid was
    /// refunded with the cancellation).
    Voided,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct InstallmentView {
    /// 1-based.
    pub number: i16,
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2027-01-10")]
    pub due_on: Date,
    pub amount_cents: i64,
    /// What customer payments settled of it.
    pub paid_cents: i64,
    pub state: InstallmentState,
    /// Days past the due date while late; 0 otherwise.
    pub days_late: i64,
}

/// The fiado part of a sale.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FiadoView {
    /// The fiado payment row's amount.
    pub amount_cents: i64,
    pub paid_cents: i64,
    /// Still owed (0 once the sale is cancelled).
    pub open_cents: i64,
    /// By number.
    pub installments: Vec<InstallmentView>,
}

/// The fiado part of a sale, in a listing.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FiadoSummary {
    pub amount_cents: i64,
    pub paid_cents: i64,
    pub installment_count: i16,
}

/// How much of a customer payment went to one installment.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct AllocationView {
    pub sale_id: Uuid,
    pub number: i16,
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2027-01-10")]
    pub due_on: Date,
    pub amount_cents: i64,
}

/// A payment a customer made towards their fiado, and what it settled.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ReceivedPayment {
    pub id: Uuid,
    pub customer_id: Uuid,
    /// Where it was received.
    pub store: StoreRef,
    pub method: PaymentMethodView,
    pub amount_cents: i64,
    /// The installments of a credit card payment; `null` when it wasn't one,
    /// or when nobody recorded them (before the API asked).
    pub card_installments: Option<i16>,
    pub note: Option<String>,
    /// When it was recorded.
    #[serde(with = "time::serde::rfc3339")]
    pub received_at: OffsetDateTime,
    /// The day it was received (America/Fortaleza); earlier than `received_at`'s day when it
    /// was typed in late.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-20")]
    pub received_on: Date,
    pub received_by: UserRef,
    /// Oldest due date first; those in stores the reader can't access are
    /// left out.
    pub allocations: Vec<AllocationView>,
}

/// One installment in a customer's account.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct AccountInstallment {
    pub sale_id: Uuid,
    pub store: StoreRef,
    #[serde(with = "time::serde::rfc3339")]
    pub sold_at: OffsetDateTime,
    /// The day the sale was made (America/Fortaleza); earlier than `sold_at`'s day when it
    /// was typed in late.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-20")]
    pub sold_on: Date,
    /// How many installments the sale's fiado has.
    pub installment_count: i16,
    pub installment: InstallmentView,
}

/// A customer's fiado, limited to the stores the caller accesses.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CustomerAccount {
    pub customer: Customer,
    /// Still owed over every open or late installment.
    pub balance_cents: i64,
    /// The part of the balance already past due.
    pub late_cents: i64,
    /// In the order payments settle them: due date, older sale, number.
    pub installments: Vec<AccountInstallment>,
    /// The latest `received_on` first, then the last recorded.
    pub payments: Vec<ReceivedPayment>,
}

/// A customer with installments past due.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LateCustomer {
    pub customer: CustomerRef,
    pub phone: Option<String>,
    /// Everything still owed, late or not.
    pub balance_cents: i64,
    /// Still owed on installments past due.
    pub late_cents: i64,
    pub late_installments: i64,
    /// The oldest unpaid due date.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-11-10")]
    pub oldest_due_on: Date,
    /// Days since that date.
    pub days_late: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LatePage {
    /// Longest overdue first (oldest unpaid due date), then by customer id.
    pub items: Vec<LateCustomer>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}
