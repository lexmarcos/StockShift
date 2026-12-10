//! What the stock count use cases return. Serialized as-is.

use catalog::UserRef;
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use super::transfer_views::UnitLine;
use super::views::StoreRef;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CountStatus {
    Open,
    /// Read-only: its outcome was recorded when it closed.
    Closed,
}

/// Why a scanned unit isn't one the store should hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum UnexpectedWhy {
    /// In stock in another store.
    OtherStore,
    InTransit,
    Sold,
    WrittenOff,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UnexpectedUnit {
    pub unit: UnitLine,
    pub why: UnexpectedWhy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CountMissingView {
    WriteOff,
    Keep,
}

/// What the closer decided.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CountClosingView {
    pub missing: CountMissingView,
    pub bring_here: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Count {
    pub id: Uuid,
    pub store: StoreRef,
    pub status: CountStatus,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    #[serde(with = "time::serde::rfc3339::option")]
    pub closed_at: Option<OffsetDateTime>,
    pub closed_by: Option<UserRef>,
    pub note: Option<String>,
    /// Distinct units scanned.
    pub scanned_count: i64,
    /// Units in stock in the store: now while open, at closing once closed.
    pub expected_count: i64,
    /// Expected and not scanned, by code.
    pub missing: Vec<UnitLine>,
    /// Scanned and not expected, by code.
    pub unexpected: Vec<UnexpectedUnit>,
    /// `null` while open.
    pub closing: Option<CountClosingView>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CountSummary {
    pub id: Uuid,
    pub store: StoreRef,
    pub status: CountStatus,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    pub created_by: UserRef,
    #[serde(with = "time::serde::rfc3339::option")]
    pub closed_at: Option<OffsetDateTime>,
    pub closed_by: Option<UserRef>,
    pub note: Option<String>,
    pub scanned_count: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CountPage {
    /// Newest first.
    pub items: Vec<CountSummary>,
    pub next_cursor: Option<String>,
}

/// One unit of a scan request, as the count sees it.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ScannedUnit {
    pub unit: UnitLine,
    /// In stock in this store, as expected.
    pub expected: bool,
    /// Why not, when not expected.
    pub why: Option<UnexpectedWhy>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CountProgress {
    pub scanned_count: i64,
    pub expected_count: i64,
    pub missing_count: i64,
    pub unexpected_count: i64,
    /// The units of this request, in the order sent.
    pub scanned: Vec<ScannedUnit>,
}
