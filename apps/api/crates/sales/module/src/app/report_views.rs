//! What the sales reports return: the month, what was sold by brand and by
//! product, what customers owe and what is running low. Profit is
//! `ShownCost`: `null` unless the caller holds `costs.view`.

use catalog::{NamedRef, VariantRef};
use inventory::{ReportPeriod, StoreRef};
use platform::auth::cost::ShownCost;
use serde::{Deserialize, Serialize};
use time::Date;
use utoipa::ToSchema;

use super::customer_views::CustomerRef;
use super::views::PaymentMethodView;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct MonthReport {
    /// `YYYY-MM`.
    #[schema(example = "2026-12")]
    pub month: String,
    /// False for the current month, which runs until today.
    pub finished: bool,
    pub current: PeriodFigures,
    /// The month before: as many days as `current` for the current month
    /// (all of it when it is shorter), whole for a finished one.
    pub previous: PeriodFigures,
    /// The day of the first sale (not cancelled) ever made in the stores
    /// asked for; `null` without any. Later than `previous.period.from`, the
    /// comparison isn't fair yet.
    #[serde(serialize_with = "kernel::calendar_date::serialize_option")]
    #[schema(value_type = Option<String>, format = Date, example = "2026-10-03")]
    pub first_sale_on: Option<Date>,
    /// Today's sales, whatever the month asked for.
    pub today: DaySales,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct DaySales {
    /// America/Fortaleza.
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-25")]
    pub on: Date,
    pub sold_cents: i64,
    pub sale_count: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PeriodFigures {
    pub period: ReportPeriod,
    /// Totals of the sales made in the period and not cancelled, fiado
    /// included.
    pub sold_cents: i64,
    /// How many sales those are.
    pub sale_count: i64,
    /// Sales made in the period and cancelled since (whenever that was).
    pub cancelled_count: i64,
    /// `sold_cents` minus what the units cost; card fees, freight and rent
    /// aren't deducted.
    pub profit_cents: ShownCost,
    pub received: Received,
}

/// Money that came in, less what was given back.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Received {
    /// `from_sales_cents` + `from_fiado_cents` − `refunded_cents`; negative
    /// when more was given back.
    pub total_cents: i64,
    /// Paid with the sales made in the period (all but fiado), those
    /// cancelled later included.
    pub from_sales_cents: i64,
    /// Paid by customers towards their fiado, by the day they paid.
    pub from_fiado_cents: i64,
    /// Given back by the sales cancelled in the period, whenever they were
    /// made.
    pub refunded_cents: i64,
    /// Received by debit and credit card, sales and fiado, before refunds.
    /// The card fees aren't deducted from it (nobody records them).
    pub by_card_cents: i64,
    /// cash, pix, debit_card, credit_card, always the four; each column
    /// sums to the one above.
    pub by_method: Vec<MethodReceived>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct MethodReceived {
    /// Never `fiado`.
    pub method: PaymentMethodView,
    pub total_cents: i64,
    pub from_sales_cents: i64,
    pub from_fiado_cents: i64,
    pub refunded_cents: i64,
}

/// What a sales ranking is ordered by, the most first.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum SalesOrder {
    /// What was charged, after discounts.
    #[default]
    Net,
    Units,
    /// Needs `costs.view`.
    Profit,
}

/// Units sold in a period (cancelled sales out).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SoldTotals {
    pub units: i64,
    /// What was charged for them, each sale's discount shared among its
    /// units in proportion to price. Over every item it is the month
    /// report's `sold_cents`.
    pub net_cents: i64,
    /// `net_cents` minus what they cost.
    pub profit_cents: ShownCost,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BrandSales {
    /// `null` = products without a brand.
    pub brand: Option<NamedRef>,
    pub sold: SoldTotals,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SalesByBrand {
    /// Over every brand.
    pub total: SoldTotals,
    /// Every brand with a sale in the period, in the order asked.
    pub items: Vec<BrandSales>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProductSales {
    pub variant: VariantRef,
    pub sold: SoldTotals,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SalesByProduct {
    /// Over every variant, not only this page's.
    pub total: SoldTotals,
    /// Variants sold in the period, in the order asked, 30 per page.
    pub items: Vec<ProductSales>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

/// What customers owe in the stores asked for; voided installments out.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FiadoReport {
    /// Over every customer, not only this page's.
    pub balance_cents: i64,
    /// The part of it past due.
    pub late_cents: i64,
    /// The next 7 days, today included.
    pub due_soon: ReportPeriod,
    /// The part of it due on those days.
    pub due_soon_cents: i64,
    /// Every customer who owes something, 30 per page: the late ones, the
    /// longest overdue first; then the others, the next due first.
    pub items: Vec<FiadoCustomer>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

/// A customer who owes something.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct FiadoCustomer {
    pub customer: CustomerRef,
    pub phone: Option<String>,
    /// Everything still owed, late or not.
    pub balance_cents: i64,
    /// Still owed past due, on installments and old debts.
    pub late_cents: i64,
    pub late_installments: i64,
    /// Old debts past their deadline, not counted in `late_installments`.
    /// Always sent; optional so older clients' types still match.
    #[schema(required = false)]
    pub late_old_debts: i64,
    /// The oldest unpaid date already past; `null` when nothing is late.
    #[serde(serialize_with = "kernel::calendar_date::serialize_option")]
    #[schema(value_type = Option<String>, format = Date, example = "2026-11-10")]
    pub oldest_due_on: Option<Date>,
    /// Days since that date; 0 when nothing is late.
    pub days_late: i64,
    /// The first unpaid date from today on; `null` when all of it is late, or
    /// what isn't is an old debt without a deadline.
    #[serde(serialize_with = "kernel::calendar_date::serialize_option")]
    #[schema(value_type = Option<String>, format = Date, example = "2027-01-10")]
    pub next_due_on: Option<Date>,
}

/// A variant selling faster than its stock in a store lasts.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RunningLowItem {
    pub variant: VariantRef,
    pub store: StoreRef,
    /// Sold there in the period (cancelled sales out).
    pub sold_units: i64,
    /// In stock there and not expired; units a payment link reserves count.
    pub available_units: i64,
    /// On their way there.
    pub incoming_units: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RunningLow {
    /// The last 60 days, today included.
    pub period: ReportPeriod,
    /// Variants that sold 2 or more in a store and have at most half of that
    /// left there (available + incoming); the least left for what sells
    /// first, 30 per page. Archived stores are left out.
    pub items: Vec<RunningLowItem>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}
