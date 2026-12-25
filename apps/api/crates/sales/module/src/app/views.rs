//! What the sale routes return. Costs and profit are `ShownCost`: `null`
//! unless the caller holds `costs.view`.

use catalog::{UserRef, VariantRef};
use inventory::{Lot, StoreRef};
use platform::auth::cost::ShownCost;
use sales_domain::{PaymentMethod, SaleStatus};
use serde::{Deserialize, Serialize};
use time::{Date, OffsetDateTime};
use utoipa::ToSchema;
use uuid::Uuid;

use super::charge_views::PaymentCharge;
use super::customer_views::CustomerRef;
use super::fiado_views::{FiadoSummary, FiadoView};
use super::payment_link_views::PaymentLinkRef;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PaymentMethodView {
    Cash,
    Pix,
    DebitCard,
    CreditCard,
    /// On credit, in installments (needs a customer; see `fiado` on the sale).
    Fiado,
}

impl From<PaymentMethod> for PaymentMethodView {
    fn from(method: PaymentMethod) -> Self {
        match method {
            PaymentMethod::Cash => Self::Cash,
            PaymentMethod::Pix => Self::Pix,
            PaymentMethod::DebitCard => Self::DebitCard,
            PaymentMethod::CreditCard => Self::CreditCard,
            PaymentMethod::Fiado => Self::Fiado,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SaleStatusView {
    Completed,
    Cancelled,
}

impl From<SaleStatus> for SaleStatusView {
    fn from(status: SaleStatus) -> Self {
        match status {
            SaleStatus::Completed => Self::Completed,
            SaleStatus::Cancelled => Self::Cancelled,
        }
    }
}

impl From<SaleStatusView> for SaleStatus {
    fn from(status: SaleStatusView) -> Self {
        match status {
            SaleStatusView::Completed => Self::Completed,
            SaleStatusView::Cancelled => Self::Cancelled,
        }
    }
}

/// A refund of a cancelled sale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct PaymentView {
    pub method: PaymentMethodView,
    pub amount_cents: i64,
}

/// A payment of a sale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct SalePaymentView {
    pub method: PaymentMethodView,
    pub amount_cents: i64,
    /// The charge made in InfinitePay's app; `null` when there was none
    /// (another card machine, or not a card).
    pub charge: Option<PaymentCharge>,
    /// The payment link it came through; `null` when none.
    pub payment_link: Option<PaymentLinkRef>,
    /// The installments of a credit card payment, wherever they are
    /// recorded (the charge, the payment link, or typed in for another card
    /// machine); `null` when it isn't one, or when nobody knows (before the
    /// API asked, or a link the seller confirmed by hand).
    pub card_installments: Option<i16>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SaleLine {
    pub code: String,
    pub variant: VariantRef,
    pub lot: Lot,
    /// The store's effective price when it was sold.
    pub unit_price_cents: i64,
    /// What the unit cost.
    pub unit_cost_cents: ShownCost,
    /// Back in stock (the sale was cancelled).
    pub returned: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Cancellation {
    pub by: UserRef,
    #[serde(with = "time::serde::rfc3339")]
    pub at: OffsetDateTime,
    pub reason: Option<String>,
    /// What was given back, by method; sums to what was received.
    pub refunds: Vec<PaymentView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Sale {
    pub id: Uuid,
    pub store: StoreRef,
    pub status: SaleStatusView,
    /// When it was recorded.
    #[serde(with = "time::serde::rfc3339")]
    pub sold_at: OffsetDateTime,
    /// The day it was made (America/Fortaleza); earlier than `sold_at`'s day when it
    /// was typed in late.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-20")]
    pub sold_on: Date,
    pub seller: UserRef,
    pub customer: Option<CustomerRef>,
    pub note: Option<String>,
    /// In code order.
    pub lines: Vec<SaleLine>,
    /// Sum of the lines' prices.
    pub subtotal_cents: i64,
    /// On the total only, in cents (a percent asked for was resolved).
    pub discount_cents: i64,
    /// Subtotal minus discount; the payments sum to it.
    pub total_cents: i64,
    pub payments: Vec<SalePaymentView>,
    /// Sum of the lines' costs.
    pub cost_cents: ShownCost,
    /// Total minus cost.
    pub profit_cents: ShownCost,
    /// `null` unless cancelled.
    pub cancellation: Option<Cancellation>,
    /// The fiado payment's installments and what was paid; `null` without
    /// fiado.
    pub fiado: Option<FiadoView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SaleSummary {
    pub id: Uuid,
    pub store: StoreRef,
    pub status: SaleStatusView,
    /// When it was recorded.
    #[serde(with = "time::serde::rfc3339")]
    pub sold_at: OffsetDateTime,
    /// The day it was made (America/Fortaleza); earlier than `sold_at`'s day when it
    /// was typed in late.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-20")]
    pub sold_on: Date,
    pub seller: UserRef,
    pub customer: Option<CustomerRef>,
    pub unit_count: i64,
    pub total_cents: i64,
    /// `null` without fiado.
    pub fiado: Option<FiadoSummary>,
    /// The payment link that paid it; `null` when none.
    pub payment_link: Option<PaymentLinkRef>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SalePage {
    /// Newest first.
    pub items: Vec<SaleSummary>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

/// A scanned unit as the selling screen shows it.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UnitForSale {
    pub code: String,
    /// Product name, brand and variant label.
    pub variant: VariantRef,
    /// The product's cover photo (`/catalog/photos/{id}`), if it has one.
    pub photo_url: Option<String>,
    pub lot: Lot,
    /// The store's effective price now (its override, or the catalog's).
    pub price_cents: i64,
    pub cost_cents: ShownCost,
    /// Whether it can be sold in this store now.
    pub sellable: bool,
    /// Why not ("already sold", "in another store", "in transit between
    /// stores", "already written off", "expired on 2026-12-01", "reserved by a
    /// payment link until 2026-12-17T15:10:00Z", in UTC); `null` when sellable.
    pub refusal: Option<String>,
}
