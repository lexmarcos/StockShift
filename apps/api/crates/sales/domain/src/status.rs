//! A sale's status. Mirrors `sales.status` (CHECK) and the update guard
//! (migration 0021): completed → cancelled, once.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SaleStatus {
    Completed,
    Cancelled,
}

/// Cancelling a sale that already is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the sale is already cancelled")]
pub struct SaleAlreadyCancelled;

impl SaleStatus {
    pub const ALL: [SaleStatus; 2] = [Self::Completed, Self::Cancelled];

    /// The `sales.status` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
        }
    }

    /// ```
    /// use sales_domain::SaleStatus;
    /// assert_eq!(SaleStatus::parse("cancelled"), Some(SaleStatus::Cancelled));
    /// ```
    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|status| status.as_str() == raw)
    }

    /// The status after cancelling; only a completed sale can be.
    ///
    /// ```
    /// use sales_domain::SaleStatus;
    /// assert_eq!(SaleStatus::Completed.cancel(), Ok(SaleStatus::Cancelled));
    /// assert!(SaleStatus::Cancelled.cancel().is_err());
    /// ```
    pub fn cancel(self) -> Result<SaleStatus, SaleAlreadyCancelled> {
        match self {
            Self::Completed => Ok(Self::Cancelled),
            Self::Cancelled => Err(SaleAlreadyCancelled),
        }
    }
}
