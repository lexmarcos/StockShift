//! What the payment link routes return, and the link a sale was paid
//! through. No `Debug` where the address is: it never reaches a log.

use catalog::{UserRef, VariantRef};
use inventory::StoreRef;
use sales_domain::PaymentLinkStatus;
use serde::Serialize;
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::customer_views::CustomerRef;
use super::views::PaymentMethodView;

/// Whether this company can charge by link.
#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
pub struct PaymentLinkAvailability {
    /// `POST /payment-links` works; `false` hides the feature.
    pub available: bool,
    /// InfinitePay tells when a link is paid; `false` = the seller confirms.
    pub automatic: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PaymentLinkStatusView {
    /// The customer may pay until `expires_at`. Past it (`expired`) it may
    /// still have been paid in time: confirm it or give it up.
    Waiting,
    /// Paid; `sale_id` is the sale it made.
    Sold,
    /// Given up.
    Cancelled,
    /// Paid, but no sale was made (`unsold` says why): sell or refund it.
    Paid,
    /// Paid, then given back in InfinitePay's app.
    Refunded,
}

impl From<PaymentLinkStatus> for PaymentLinkStatusView {
    fn from(status: PaymentLinkStatus) -> Self {
        match status {
            PaymentLinkStatus::Waiting => Self::Waiting,
            PaymentLinkStatus::Sold => Self::Sold,
            PaymentLinkStatus::Cancelled => Self::Cancelled,
            PaymentLinkStatus::Paid => Self::Paid,
            PaymentLinkStatus::Refunded => Self::Refunded,
        }
    }
}

/// Why InfinitePay gave no address to this request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum UrlProblem {
    /// It said no (key, handle or account): asking again won't help until
    /// that is fixed.
    Refused,
    /// No usable answer: ask again.
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LinkConfirmer {
    /// The seller saw it in InfinitePay's app.
    Seller,
    /// InfinitePay said so.
    Infinitepay,
}

/// What is known of the payment.
#[derive(Clone, Serialize, ToSchema)]
pub struct LinkPayment {
    /// pix or credit_card.
    pub method: PaymentMethodView,
    pub confirmed_by: LinkConfirmer,
    /// What the customer paid, interest included; `null`, like the fields
    /// below, when the seller confirmed.
    pub paid_cents: Option<i64>,
    pub installments: Option<i16>,
    pub receipt_url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum UnsoldReason {
    /// It had been given up when its payment was confirmed.
    GivenUp,
    /// A unit can't be sold; `detail` names the first and why.
    UnitUnavailable,
    CustomerArchived,
    /// Any other refusal of a sale.
    Refused,
}

/// Why a paid link made no sale, as of the last try.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct Unsold {
    pub reason: UnsoldReason,
    /// "unit 7K3QX9M can't be sold: already sold".
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PaymentLinkLine {
    pub code: String,
    pub variant: VariantRef,
    /// The store's effective price when the link was made: what it sells for.
    pub unit_price_cents: i64,
}

#[derive(Clone, Serialize, ToSchema)]
pub struct PaymentLink {
    pub id: Uuid,
    pub store: StoreRef,
    pub status: PaymentLinkStatusView,
    /// Waiting past `expires_at`.
    pub expired: bool,
    /// What the customer opens; `null` while InfinitePay gave none:
    /// `POST /payment-links/{id}/url` asks again.
    pub url: Option<String>,
    /// Only in the answer of a request that asked InfinitePay for the
    /// address and got none; `null` otherwise.
    pub url_problem: Option<UrlProblem>,
    /// What InfinitePay's page calls the purchase.
    pub description: String,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    /// 24 h after `created_at`.
    #[serde(with = "time::serde::rfc3339")]
    pub expires_at: OffsetDateTime,
    /// Until when its units can't be sold otherwise: a little past
    /// `expires_at`; `null` once they can.
    #[serde(with = "time::serde::rfc3339::option")]
    pub reserved_until: Option<OffsetDateTime>,
    pub customer: Option<CustomerRef>,
    pub note: Option<String>,
    /// In code order.
    pub lines: Vec<PaymentLinkLine>,
    pub subtotal_cents: i64,
    /// On the total only, in cents.
    pub discount_cents: i64,
    /// What the customer is charged (interest apart).
    pub total_cents: i64,
    /// When it was last confirmed, sold or given up, and by whom.
    #[serde(with = "time::serde::rfc3339::option")]
    pub decided_at: Option<OffsetDateTime>,
    pub decided_by: Option<UserRef>,
    /// `null` until confirmed.
    pub payment: Option<LinkPayment>,
    /// `null` unless paid or refunded.
    pub unsold: Option<Unsold>,
    /// `null` unless sold (it stays once that sale is cancelled).
    pub sale_id: Option<Uuid>,
    #[serde(with = "time::serde::rfc3339::option")]
    pub refunded_at: Option<OffsetDateTime>,
}

#[derive(Clone, Serialize, ToSchema)]
pub struct PaymentLinkSummary {
    pub id: Uuid,
    pub store: StoreRef,
    /// waiting or paid.
    pub status: PaymentLinkStatusView,
    /// Waiting past `expires_at`.
    pub expired: bool,
    /// `null` while InfinitePay gave none.
    pub url: Option<String>,
    pub description: String,
    pub unit_count: i16,
    pub total_cents: i64,
    pub customer: Option<CustomerRef>,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub expires_at: OffsetDateTime,
    /// `null` while waiting.
    pub unsold: Option<Unsold>,
}

#[derive(Clone, Serialize, ToSchema)]
pub struct PaymentLinkPage {
    /// Newest first.
    pub items: Vec<PaymentLinkSummary>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

/// The payment link a sale was paid through.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
pub struct PaymentLinkRef {
    pub id: Uuid,
}
