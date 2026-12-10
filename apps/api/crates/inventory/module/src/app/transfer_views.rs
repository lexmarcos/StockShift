//! What the transfer and count use cases return. Serialized as-is.

use catalog::{UserRef, VariantRef};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::views::{Lot, StoreRef};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TransferStatus {
    /// Some units may still be on their way; the destination receives them.
    InTransit,
    /// Settled: nothing is in transit any more.
    Completed,
}

/// Where one unit of a transfer stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TransferUnitState {
    InTransit,
    Received,
    /// Back at the origin (completed with `return`).
    Returned,
    /// Written off at the origin as lost (completed with `lost`).
    Lost,
}

/// What a completion did with the units still in transit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TransferMissingView {
    Return,
    Lost,
}

/// A unit as a document lists it: code, variant and lot, readable even when
/// the unit itself is in a store the caller can't access.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UnitLine {
    pub code: String,
    pub variant: VariantRef,
    pub lot: Lot,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TransferUnit {
    pub code: String,
    pub variant: VariantRef,
    pub lot: Lot,
    pub state: TransferUnitState,
}

/// Units per state.
#[derive(Debug, Clone, Default, Serialize, ToSchema)]
pub struct TransferUnitCounts {
    pub in_transit: i64,
    pub received: i64,
    pub returned: i64,
    pub lost: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TransferSummary {
    pub id: Uuid,
    pub status: TransferStatus,
    pub from_store: StoreRef,
    pub to_store: StoreRef,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    pub note: Option<String>,
    pub units: TransferUnitCounts,
    #[serde(with = "time::serde::rfc3339::option")]
    pub completed_at: Option<OffsetDateTime>,
    pub completed_by: Option<UserRef>,
    /// Set when completed with units still in transit (or when the caller
    /// said it anyway); `null` otherwise.
    pub missing: Option<TransferMissingView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Transfer {
    pub id: Uuid,
    pub status: TransferStatus,
    pub from_store: StoreRef,
    pub to_store: StoreRef,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    pub note: Option<String>,
    /// By code.
    pub units: Vec<TransferUnit>,
    #[serde(with = "time::serde::rfc3339::option")]
    pub completed_at: Option<OffsetDateTime>,
    pub completed_by: Option<UserRef>,
    pub missing: Option<TransferMissingView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TransferPage {
    /// Newest first.
    pub items: Vec<TransferSummary>,
    pub next_cursor: Option<String>,
}
