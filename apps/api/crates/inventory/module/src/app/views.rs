//! What the inventory returns. Serialized as-is by the HTTP layer.

use catalog::{UserRef, VariantRef};
use platform::auth::cost::ShownCost;
use serde::Serialize;
use time::{Date, OffsetDateTime};
use utoipa::ToSchema;
use uuid::Uuid;

/// `YYYY-MM-DD` for calendar dates (expiry), in and out of JSON: the
/// shared `kernel::calendar_date`, wrapped for the optional expiry.
pub(crate) mod calendar_date {
    use serde::Serializer;
    use time::Date;

    pub(crate) fn serialize<S: Serializer>(date: &Option<Date>, out: S) -> Result<S::Ok, S::Error> {
        kernel::calendar_date::serialize_option(date, out)
    }

    pub(crate) fn format(date: Date) -> String {
        kernel::calendar_date::format(date)
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Store {
    pub id: Uuid,
    pub name: String,
    pub archived: bool,
    /// Units in stock in this store.
    pub unit_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct StoreRef {
    pub id: Uuid,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StoreMember {
    pub id: Uuid,
    pub display_name: String,
    pub email: String,
}

/// A variant's effective price in a store.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StorePrice {
    pub variant_id: Uuid,
    /// The store's override, or the catalog price when there is none.
    pub sale_price_cents: i64,
    pub overridden: bool,
}

/// The newest cost recorded for a variant by any entry of the company
/// (the next entry's prefill).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LastCost {
    pub variant_id: Uuid,
    /// What one unit cost in that entry; `null` without `costs.view`.
    pub unit_cost_cents: ShownCost,
}

/// One product's stock in the caller's stores (the product list).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProductStock {
    pub product_id: Uuid,
    /// Units in stock over all its variants, expired ones included; units
    /// in transit count in no store.
    pub in_stock: i64,
    /// Distinct lots among those units.
    pub lots: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct Lot {
    pub id: Uuid,
    /// Manufacturer lot code; `null` when the product has none.
    pub code: Option<String>,
    #[serde(serialize_with = "calendar_date::serialize")]
    #[schema(value_type = Option<String>, format = Date, example = "2027-03-31")]
    pub expires_on: Option<Date>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct EntryItemView {
    pub variant: VariantRef,
    pub lot: Lot,
    pub quantity: i32,
    /// What one unit cost.
    pub unit_cost_cents: ShownCost,
    /// The codes printed on this item's labels (QR payload: `SS1:` + code).
    pub unit_codes: Vec<String>,
}

/// Why an entry's units came into stock.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    /// An order received.
    Purchase,
    /// Stock the company already had: not a purchase of that day.
    Opening,
}

impl From<inventory_domain::EntryKind> for EntryKind {
    fn from(kind: inventory_domain::EntryKind) -> Self {
        match kind {
            inventory_domain::EntryKind::Purchase => Self::Purchase,
            inventory_domain::EntryKind::Opening => Self::Opening,
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Entry {
    pub id: Uuid,
    pub kind: EntryKind,
    pub store: StoreRef,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    pub note: Option<String>,
    /// In the order they were sent.
    pub items: Vec<EntryItemView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct EntrySummary {
    pub id: Uuid,
    pub kind: EntryKind,
    pub store: StoreRef,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    pub note: Option<String>,
    pub item_count: i64,
    pub unit_count: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct EntryPage {
    /// Newest first.
    pub items: Vec<EntrySummary>,
    /// Pass as `cursor` for the next page; `null` on the last page.
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum UnitStatusView {
    InStock,
    InTransit,
    Sold,
    WrittenOff,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum MovementKind {
    Received,
    WrittenOff,
    TransferredOut,
    TransferredIn,
    /// Back at the origin: its transfer was completed with `return`.
    TransferReturned,
    Sold,
    Returned,
    CountAdjusted,
}

/// Why units were written off (`other` needs a note).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum WriteOffReason {
    Damaged,
    Expired,
    Gift,
    OwnUse,
    Lost,
    Other,
}

impl From<inventory_domain::WriteOffReason> for WriteOffReason {
    fn from(reason: inventory_domain::WriteOffReason) -> Self {
        use inventory_domain::WriteOffReason as Domain;
        match reason {
            Domain::Damaged => Self::Damaged,
            Domain::Expired => Self::Expired,
            Domain::Gift => Self::Gift,
            Domain::OwnUse => Self::OwnUse,
            Domain::Lost => Self::Lost,
            Domain::Other => Self::Other,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceKind {
    Entry,
    WriteOff,
    Transfer,
    Sale,
    Count,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct MovementReference {
    pub kind: ReferenceKind,
    pub id: Uuid,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Movement {
    pub kind: MovementKind,
    #[serde(with = "time::serde::rfc3339")]
    pub at: OffsetDateTime,
    pub by: UserRef,
    pub from_store: Option<StoreRef>,
    pub to_store: Option<StoreRef>,
    pub reference: Option<MovementReference>,
    /// Write-offs: why; otherwise `null`.
    pub reason: Option<WriteOffReason>,
    /// The note of the referenced entry or write-off.
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UnitDetail {
    pub code: String,
    pub status: UnitStatusView,
    /// Where it is, or where it left from (sold, written off); `null` in transit.
    pub store: Option<StoreRef>,
    /// What the unit cost (its entry line).
    pub cost_cents: ShownCost,
    pub variant: VariantRef,
    pub lot: Lot,
    /// The lot's expiry is before today (America/Fortaleza).
    pub expired: bool,
    /// Effective price in the unit's store; the catalog price in transit.
    pub sale_price_cents: i64,
    #[serde(with = "time::serde::rfc3339")]
    pub received_at: OffsetDateTime,
    /// Oldest first.
    pub history: Vec<Movement>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LotStock {
    pub lot: Lot,
    pub in_stock: i64,
    pub expired: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StoreStock {
    pub store: StoreRef,
    pub sale_price_cents: i64,
    pub overridden: bool,
    pub in_stock: i64,
    /// Units of open transfers on their way here (not in `in_stock`).
    pub in_transit: i64,
    /// Lots with units in stock here, by expiry (no expiry last).
    pub lots: Vec<LotStock>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct VariantStock {
    pub variant: VariantRef,
    /// Every active store the caller can access, plus archived ones still
    /// holding stock; sorted by name.
    pub stores: Vec<StoreStock>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct StoreCount {
    pub store_id: Uuid,
    pub in_stock: i64,
    /// On their way to this store (not in `in_stock`).
    pub in_transit: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OverviewItem {
    pub variant: VariantRef,
    pub in_stock: i64,
    /// On their way to the caller's stores (not in `in_stock`).
    pub in_transit: i64,
    /// Earliest expiry among its units in stock (in the filtered stores).
    #[serde(serialize_with = "calendar_date::serialize")]
    #[schema(value_type = Option<String>, format = Date, example = "2027-03-31")]
    pub next_expiry: Option<Date>,
    pub stores: Vec<StoreCount>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OverviewPage {
    pub items: Vec<OverviewItem>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct WrittenOffUnit {
    pub code: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct WriteOff {
    pub id: Uuid,
    pub reason: WriteOffReason,
    pub units: Vec<WrittenOffUnit>,
}
