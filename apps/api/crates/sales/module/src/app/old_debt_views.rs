//! What the old debt routes return, and the old debts of an account: the
//! card (its balance, day, deadline and lines), what is paid of it and
//! where it stands today.

use catalog::UserRef;
use inventory::StoreRef;
use sales_domain::OldDebtLineKind;
use serde::Serialize;
use time::{Date, OffsetDateTime};
use utoipa::ToSchema;
use uuid::Uuid;

use super::fiado_views::InstallmentState;

/// What a line of the card says happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OldDebtLineKindView {
    /// The customer bought: the debt grew.
    Purchase,
    /// The customer paid: the debt shrank.
    Payment,
}

impl From<OldDebtLineKind> for OldDebtLineKindView {
    fn from(kind: OldDebtLineKind) -> Self {
        match kind {
            OldDebtLineKind::Purchase => Self::Purchase,
            OldDebtLineKind::Payment => Self::Payment,
        }
    }
}

/// One line of the paper card.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OldDebtLineView {
    pub kind: OldDebtLineKindView,
    pub amount_cents: i64,
    /// `null` when the card doesn't say.
    #[serde(serialize_with = "kernel::calendar_date::serialize_option")]
    #[schema(value_type = Option<String>, format = Date, example = "2026-03-10")]
    pub happened_on: Option<Date>,
    pub description: Option<String>,
}

/// Who voided an old debt, when and why.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OldDebtVoid {
    #[serde(with = "time::serde::rfc3339")]
    pub voided_at: OffsetDateTime,
    pub voided_by: UserRef,
    pub reason: Option<String>,
}

/// What a customer already owed on a paper card before the app.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OldDebtView {
    pub id: Uuid,
    pub customer_id: Uuid,
    /// The store it is owed in.
    pub store: StoreRef,
    /// Owed before the card's first line.
    pub opening_cents: i64,
    /// The balance on `as_of`: opening + purchases - payments.
    pub amount_cents: i64,
    /// What customer payments settled of it since.
    pub paid_cents: i64,
    /// Still owed (0 once voided).
    pub open_cents: i64,
    /// The day the balance was true. A payment received before it doesn't
    /// settle this debt.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-20")]
    pub as_of: Date,
    /// The agreed deadline; `null` = none: never late.
    #[serde(serialize_with = "kernel::calendar_date::serialize_option")]
    #[schema(value_type = Option<String>, format = Date, example = "2027-01-31")]
    pub due_on: Option<Date>,
    /// `voided` = it was a typing mistake.
    pub state: InstallmentState,
    /// Days past the deadline while late; 0 otherwise.
    pub days_late: i64,
    pub note: Option<String>,
    #[serde(with = "time::serde::rfc3339")]
    pub recorded_at: OffsetDateTime,
    pub recorded_by: UserRef,
    /// `null` while it stands.
    pub voided: Option<OldDebtVoid>,
    /// In the card's order.
    pub lines: Vec<OldDebtLineView>,
}

/// How much of a customer payment went to an old debt.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OldDebtAllocationView {
    pub old_debt_id: Uuid,
    /// The day the old debt's balance was true.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-20")]
    pub as_of: Date,
    pub amount_cents: i64,
}
