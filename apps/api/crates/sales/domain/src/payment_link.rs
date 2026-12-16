//! An InfinitePay payment link (migration 0026): what may be charged by
//! one, how long it is valid and reserves its units, the states it goes
//! through, and what the customer reads on InfinitePay's page. Mirrors the
//! `payment_links` CHECKs, `sales_link_change_refusal` and
//! `sales_link_hold_margin`.

use kernel::Money;
use time::Duration;

use crate::{PaymentMethod, SalesRuleError};

/// InfinitePay takes at least 1.00 by link.
pub const MIN_LINK_CENTS: i64 = 100;
/// From its creation; InfinitePay refuses payments after it.
pub const LINK_LIFETIME: Duration = Duration::hours(24);
/// How long past the deadline its units stay reserved, so a payment made in
/// the last second still finds them.
pub const HOLD_MARGIN: Duration = Duration::minutes(10);
pub const MAX_LINK_DESCRIPTION_CHARS: usize = 120;

/// Where a link stands. Expired is no status: a waiting link past its
/// deadline may still have been paid before it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PaymentLinkStatus {
    /// The customer may pay; its units are reserved.
    Waiting,
    /// Paid, and it made a sale.
    Sold,
    /// Given up by the seller.
    Cancelled,
    /// Paid, but no sale could be made.
    Paid,
    /// Paid, and given back in InfinitePay's app.
    Refunded,
}

/// Why a link can't make a change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum LinkChangeRefused {
    #[error("it was never confirmed as paid")]
    NeverPaid,
    #[error("it was already confirmed as paid")]
    AlreadyPaid,
    #[error("it already made a sale")]
    AlreadySold,
    #[error("it was already refunded")]
    AlreadyRefunded,
}

impl PaymentLinkStatus {
    pub const ALL: [PaymentLinkStatus; 5] = [
        Self::Waiting,
        Self::Sold,
        Self::Cancelled,
        Self::Paid,
        Self::Refunded,
    ];

    /// The `payment_links.status` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Sold => "sold",
            Self::Cancelled => "cancelled",
            Self::Paid => "paid",
            Self::Refunded => "refunded",
        }
    }

    /// ```
    /// use sales_domain::PaymentLinkStatus;
    /// assert_eq!(PaymentLinkStatus::parse("waiting"), Some(PaymentLinkStatus::Waiting));
    /// ```
    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|status| status.as_str() == raw)
    }

    /// The status after changing to `to`; the status it already has is a
    /// no-op. Money that came in stays visible: a given up link can still
    /// turn paid, and a paid one ends as a sale or a refund.
    ///
    /// ```
    /// use sales_domain::PaymentLinkStatus::{Cancelled, Paid, Refunded, Sold, Waiting};
    /// assert_eq!(Waiting.change(Sold), Ok(Sold));
    /// assert_eq!(Cancelled.change(Paid), Ok(Paid));
    /// assert!(Paid.change(Cancelled).is_err());
    /// assert!(Sold.change(Refunded).is_err());
    /// ```
    pub fn change(self, to: Self) -> Result<Self, LinkChangeRefused> {
        match (self, to) {
            (from, to) if from == to => Ok(to),
            (Self::Waiting, Self::Sold | Self::Cancelled | Self::Paid)
            | (Self::Cancelled, Self::Paid | Self::Sold)
            | (Self::Paid, Self::Sold | Self::Refunded) => Ok(to),
            (Self::Sold, _) => Err(LinkChangeRefused::AlreadySold),
            (Self::Refunded, _) => Err(LinkChangeRefused::AlreadyRefunded),
            (Self::Paid, _) => Err(LinkChangeRefused::AlreadyPaid),
            (Self::Waiting | Self::Cancelled, _) => Err(LinkChangeRefused::NeverPaid),
        }
    }
}

/// How a link was paid: InfinitePay's page takes Pix or a credit card.
///
/// ```
/// use sales_domain::{PaymentMethod, parse_link_method};
/// assert_eq!(parse_link_method("pix").unwrap(), PaymentMethod::Pix);
/// assert!(parse_link_method("debit_card").is_err());
/// ```
pub fn parse_link_method(raw: &str) -> Result<PaymentMethod, SalesRuleError> {
    PaymentMethod::parse(raw)
        .filter(|method| matches!(method, PaymentMethod::Pix | PaymentMethod::CreditCard))
        .ok_or_else(|| SalesRuleError::LinkMethod(raw.to_owned()))
}

/// ```
/// use kernel::Money;
/// assert!(sales_domain::check_link_total(Money::from_cents(100).unwrap()).is_ok());
/// assert!(sales_domain::check_link_total(Money::from_cents(99).unwrap()).is_err());
/// ```
pub fn check_link_total(total: Money) -> Result<(), SalesRuleError> {
    if total.cents() < MIN_LINK_CENTS {
        return Err(SalesRuleError::LinkTotal(total.cents()));
    }
    Ok(())
}

/// What InfinitePay's page calls the purchase: the first unit's product and
/// variation, then how many more units there are. Text for the customer, so
/// in Portuguese. A long name is cut, never the count.
///
/// ```
/// use sales_domain::link_description;
/// assert_eq!(link_description("Kaiak", Some("100 ml"), 3), "Kaiak 100 ml e mais 2");
/// assert_eq!(link_description("Kaiak", None, 1), "Kaiak");
/// ```
pub fn link_description(product: &str, label: Option<&str>, units: usize) -> String {
    let name = match label {
        Some(label) => format!("{product} {label}"),
        None => product.to_owned(),
    };
    let more = match units.saturating_sub(1) {
        0 => String::new(),
        others => format!(" e mais {others}"),
    };
    let room = MAX_LINK_DESCRIPTION_CHARS.saturating_sub(more.chars().count());
    let cut: String = name.chars().take(room).collect();
    format!("{}{more}", cut.trim_end())
}
