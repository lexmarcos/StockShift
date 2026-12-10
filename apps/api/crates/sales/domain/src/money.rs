//! A sale's money: subtotal (sum of the unit prices), discount on the total
//! only (cents, or a percent resolved to cents), total and profit. Mirrors
//! the sales CHECKs (0 <= discount <= subtotal, total = subtotal - discount)
//! and the deferred "adds up" trigger (migration 0021).

use kernel::Money;

use crate::SalesRuleError;

/// 100 %, in hundredths of a percent.
pub const MAX_PERCENT_BASIS_POINTS: u16 = 10_000;

/// A percentage in hundredths of a percent: 12.5 % = 1250. Input only: the
/// sale stores the cents it resolves to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PercentBasisPoints(u16);

impl PercentBasisPoints {
    /// 0..=100 with at most two decimals.
    ///
    /// ```
    /// use sales_domain::PercentBasisPoints;
    /// assert_eq!(PercentBasisPoints::from_percent(12.5).unwrap().basis_points(), 1250);
    /// assert!(PercentBasisPoints::from_percent(12.345).is_err());
    /// assert!(PercentBasisPoints::from_percent(100.01).is_err());
    /// ```
    pub fn from_percent(percent: f64) -> Result<Self, SalesRuleError> {
        let refused = SalesRuleError::Percent(percent);
        if !percent.is_finite() || !(0.0..=100.0).contains(&percent) {
            return Err(refused);
        }
        let scaled = percent * 100.0;
        let rounded = scaled.round();
        if (scaled - rounded).abs() > 1e-6 {
            return Err(refused);
        }
        format!("{rounded:.0}")
            .parse::<u16>()
            .map(Self)
            .map_err(|_| refused)
    }

    pub const fn basis_points(self) -> u16 {
        self.0
    }

    /// This percent of `amount`, rounded half up to the cent (commercial
    /// rounding: 10 % of 5 cents is 1 cent, 10 % of 4 cents is 0). Never more
    /// than `amount`.
    ///
    /// ```
    /// use kernel::Money;
    /// use sales_domain::PercentBasisPoints;
    /// let ten = PercentBasisPoints::from_percent(10.0).unwrap();
    /// assert_eq!(ten.of(Money::from_cents(15_995).unwrap()).cents(), 1_600);
    /// ```
    pub fn of(self, amount: Money) -> Money {
        let scaled = i128::from(amount.cents()) * i128::from(self.0);
        let cents = (scaled + i128::from(MAX_PERCENT_BASIS_POINTS / 2))
            / i128::from(MAX_PERCENT_BASIS_POINTS);
        i64::try_from(cents)
            .ok()
            .and_then(|cents| Money::from_cents(cents).ok())
            .unwrap_or(amount)
    }
}

/// The discount on a sale's total, as the client asked for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Discount {
    #[default]
    None,
    Cents(Money),
    Percent(PercentBasisPoints),
}

impl Discount {
    /// ```
    /// assert!(sales_domain::Discount::cents(-1).is_err());
    /// ```
    pub fn cents(raw: i64) -> Result<Self, SalesRuleError> {
        Money::from_cents(raw)
            .map(Self::Cents)
            .map_err(|_| SalesRuleError::NegativeDiscount(raw))
    }

    pub fn percent(raw: f64) -> Result<Self, SalesRuleError> {
        PercentBasisPoints::from_percent(raw).map(Self::Percent)
    }

    /// The discount in cents on `subtotal`; more than the subtotal → refused.
    pub fn resolve(self, subtotal: Money) -> Result<Money, SalesRuleError> {
        let discount = match self {
            Self::None => Money::ZERO,
            Self::Cents(cents) => cents,
            Self::Percent(percent) => percent.of(subtotal),
        };
        if discount > subtotal {
            return Err(SalesRuleError::DiscountOverSubtotal {
                discount: discount.cents(),
                subtotal: subtotal.cents(),
            });
        }
        Ok(discount)
    }
}

/// What a sale charges, computed by the server from the unit prices.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SaleTotals {
    pub subtotal: Money,
    pub discount: Money,
    pub total: Money,
}

impl SaleTotals {
    /// ```
    /// use kernel::Money;
    /// use sales_domain::{Discount, SaleTotals};
    /// let prices = [Money::from_cents(15_990).unwrap(), Money::from_cents(9_990).unwrap()];
    /// let totals = SaleTotals::compute(prices, Discount::cents(980).unwrap()).unwrap();
    /// assert_eq!((totals.subtotal.cents(), totals.total.cents()), (25_980, 25_000));
    /// ```
    pub fn compute(
        prices: impl IntoIterator<Item = Money>,
        discount: Discount,
    ) -> Result<Self, SalesRuleError> {
        let subtotal = prices
            .into_iter()
            .try_fold(Money::ZERO, Money::plus)
            .map_err(|error| SalesRuleError::Overflow(error.to_string()))?;
        let discount = discount.resolve(subtotal)?;
        let total = Money::from_cents(subtotal.cents() - discount.cents())
            .map_err(|error| SalesRuleError::Overflow(error.to_string()))?;
        Ok(Self {
            subtotal,
            discount,
            total,
        })
    }
}

/// Profit = what the sale charged minus what its units cost (may be negative).
///
/// ```
/// use kernel::Money;
/// assert_eq!(sales_domain::profit_cents(Money::from_cents(100).unwrap(), 130), -30);
/// ```
pub fn profit_cents(total: Money, cost_cents: i64) -> i64 {
    total.cents().saturating_sub(cost_cents)
}
