//! What the stock reports return. Costs are `ShownCost`: `null` unless the
//! caller holds `costs.view`.

use catalog::{NamedRef, VariantRef};
use kernel::DatePeriod;
use platform::auth::cost::ShownCost;
use serde::Serialize;
use time::Date;
use utoipa::ToSchema;

use super::views::{Lot, StoreRef, WriteOffReason};

/// The days a figure adds up, both included.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
pub struct ReportPeriod {
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-01")]
    pub from: Date,
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-25")]
    pub to: Date,
}

impl From<DatePeriod> for ReportPeriod {
    fn from(period: DatePeriod) -> Self {
        Self {
            from: period.from(),
            to: period.to(),
        }
    }
}

/// How soon a lot expires, counted from today (America/Fortaleza).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExpiryGroupView {
    /// Before today: can't be sold.
    Expired,
    /// Today up to 30 days from now.
    #[serde(rename = "within_30_days")]
    Within30,
    /// 31 to 60 days from now.
    #[serde(rename = "within_60_days")]
    Within60,
    /// 61 to 90 days from now.
    #[serde(rename = "within_90_days")]
    Within90,
}

impl From<inventory_domain::ExpiryGroup> for ExpiryGroupView {
    fn from(group: inventory_domain::ExpiryGroup) -> Self {
        use inventory_domain::ExpiryGroup as Domain;
        match group {
            Domain::Expired => Self::Expired,
            Domain::Within30 => Self::Within30,
            Domain::Within60 => Self::Within60,
            Domain::Within90 => Self::Within90,
        }
    }
}

/// Units in stock.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct ExpiringUnits {
    pub units: i64,
    /// Those of `units` that a payment link reserves right now.
    pub reserved_units: i64,
    /// What `units` cost.
    pub cost_cents: ShownCost,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ExpiryGroupTotal {
    pub group: ExpiryGroupView,
    pub total: ExpiringUnits,
}

/// One lot in one store.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ExpiringLot {
    pub group: ExpiryGroupView,
    /// Days until the expiry; 0 = today, negative once expired.
    pub days_left: i64,
    pub variant: VariantRef,
    /// `expires_on` is always set here.
    pub lot: Lot,
    pub store: StoreRef,
    pub stock: ExpiringUnits,
}

/// Units in stock that expired or expire in the next 90 days. Lots without
/// an expiry and units in transit are left out.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ExpiringReport {
    /// The day the groups are counted from (America/Fortaleza).
    #[serde(serialize_with = "kernel::calendar_date::serialize")]
    #[schema(value_type = String, format = Date, example = "2026-12-25")]
    pub today: Date,
    /// The four groups, soonest first, zeros included; over every lot, not
    /// only this page's.
    pub groups: Vec<ExpiryGroupTotal>,
    /// The soonest first, 30 per page.
    pub items: Vec<ExpiringLot>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

/// Some units, at cost and at today's price.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct UnitsWorth {
    pub units: i64,
    /// What they cost.
    pub cost_cents: ShownCost,
    /// What they sell for: the store's price, else the variant's.
    pub price_cents: i64,
    /// Those of `units` priced 0 (a price can be 0, never missing): they add
    /// nothing to `price_cents`.
    pub unpriced_units: i64,
}

/// Every unit is in exactly one of the three.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StockWorth {
    /// In stock and not expired.
    pub sellable: UnitsWorth,
    /// In stock, past the expiry.
    pub expired: UnitsWorth,
    /// On their way to the store (whatever their expiry), at its price.
    pub in_transit: UnitsWorth,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StoreWorth {
    pub store: StoreRef,
    pub worth: StockWorth,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BrandWorth {
    /// `null` = products without a brand.
    pub brand: Option<NamedRef>,
    pub worth: StockWorth,
}

/// Units in stock now or on their way to the stores asked for.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StockValue {
    pub total: StockWorth,
    /// Stores with a unit, by name; sums to `total`.
    pub by_store: Vec<StoreWorth>,
    /// Brands with a unit, by name, no brand last; sums to `total`.
    pub by_brand: Vec<BrandWorth>,
}

/// Units written off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct WrittenOffUnits {
    pub units: i64,
    /// What they cost.
    pub cost_cents: ShownCost,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ReasonTotal {
    pub reason: WriteOffReason,
    /// False for `gift` and `own_use`: a choice, not a loss.
    pub is_loss: bool,
    pub total: WrittenOffUnits,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LossesReport {
    pub period: ReportPeriod,
    /// damaged + expired + lost + other.
    pub lost: WrittenOffUnits,
    /// gift + own_use.
    pub given_or_used: WrittenOffUnits,
    /// The six reasons, always, in this order: damaged, expired, gift,
    /// own_use, lost, other.
    pub reasons: Vec<ReasonTotal>,
}
