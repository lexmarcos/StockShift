//! What the card charge routes return, and the charge a sale's payment was
//! made with. The reference and the codes have no `Debug`: they never reach
//! a log by accident.

use std::fmt;

use sales_domain::ChargeStatus;
use serde::Serialize;
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::views::PaymentMethodView;

/// What the seller said of the charge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CardChargeStatusView {
    /// Sent to InfinitePay's app; no answer from the seller yet.
    Open,
    Approved,
    Declined,
    /// Given back in InfinitePay's app because no sale used it.
    Refunded,
}

impl From<ChargeStatus> for CardChargeStatusView {
    fn from(status: ChargeStatus) -> Self {
        match status {
            ChargeStatus::Open => Self::Open,
            ChargeStatus::Approved => Self::Approved,
            ChargeStatus::Declined => Self::Declined,
            ChargeStatus::Refunded => Self::Refunded,
        }
    }
}

/// What InfinitePay's app brought back. Not a proof of payment: the return
/// is unsigned and a failed charge can carry codes too.
#[derive(Clone, Serialize, ToSchema)]
pub struct ChargeCodes {
    pub nsu: Uuid,
    pub aut: String,
    pub card_brand: Option<String>,
    #[serde(with = "time::serde::rfc3339")]
    pub returned_at: OffsetDateTime,
}

#[derive(Clone, Serialize, ToSchema)]
pub struct CardCharge {
    pub id: Uuid,
    /// InfinitePay's `order_id`.
    pub order_ref: String,
    pub store_id: Uuid,
    /// debit_card or credit_card.
    pub method: PaymentMethodView,
    pub amount_cents: i64,
    pub installments: i16,
    pub status: CardChargeStatusView,
    /// `null` until InfinitePay's app came back to our page.
    pub codes: Option<ChargeCodes>,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    /// The sale it paid (also once that sale is cancelled); `null` when none.
    pub sale_id: Option<Uuid>,
}

#[derive(Clone, Serialize, ToSchema)]
pub struct CardChargePage {
    /// Newest first.
    pub items: Vec<CardCharge>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

/// The charge a card payment was made with.
#[derive(Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct PaymentCharge {
    pub id: Uuid,
    pub installments: i16,
    /// `null`, like `aut`, when InfinitePay's app never came back.
    pub nsu: Option<Uuid>,
    pub aut: Option<String>,
    pub card_brand: Option<String>,
}

impl fmt::Debug for PaymentCharge {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PaymentCharge")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}
