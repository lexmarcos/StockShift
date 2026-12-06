use serde::{Deserialize, Serialize};

use crate::Quantity;

/// Non-negative amount in cents. Integer cents avoid float rounding in totals.
///
/// ```
/// let price = kernel::Money::from_cents(1_250).unwrap();
/// let qty = kernel::Quantity::new(2).unwrap();
/// assert_eq!(price.times(qty).unwrap().cents(), 2_500);
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Money(i64);

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum MoneyError {
    #[error("money must be >= 0 cents, got {0}")]
    Negative(i64),
    #[error("money overflow: {left} cents combined with {right} exceeds i64")]
    Overflow { left: i64, right: i64 },
}

impl Money {
    pub const ZERO: Self = Self(0);

    pub fn from_cents(cents: i64) -> Result<Self, MoneyError> {
        if cents < 0 {
            return Err(MoneyError::Negative(cents));
        }
        Ok(Self(cents))
    }

    pub fn cents(self) -> i64 {
        self.0
    }

    pub fn plus(self, other: Self) -> Result<Self, MoneyError> {
        let overflow = MoneyError::Overflow {
            left: self.0,
            right: other.0,
        };
        self.0.checked_add(other.0).map(Self).ok_or(overflow)
    }

    pub fn times(self, quantity: Quantity) -> Result<Self, MoneyError> {
        let overflow = MoneyError::Overflow {
            left: self.0,
            right: quantity.value(),
        };
        self.0
            .checked_mul(quantity.value())
            .map(Self)
            .ok_or(overflow)
    }
}

// Deserialize through `from_cents` so invalid JSON input never becomes Money.
impl<'de> Deserialize<'de> for Money {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = i64::deserialize(deserializer)?;
        Self::from_cents(raw).map_err(serde::de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_negative_cents() {
        assert_eq!(Money::from_cents(-1), Err(MoneyError::Negative(-1)));
    }

    #[test]
    fn plus_reports_overflow_instead_of_wrapping() {
        let max = Money::from_cents(i64::MAX).unwrap();
        let one = Money::from_cents(1).unwrap();
        assert_eq!(
            max.plus(one),
            Err(MoneyError::Overflow {
                left: i64::MAX,
                right: 1
            })
        );
    }

    #[test]
    fn times_multiplies_by_quantity() {
        let price = Money::from_cents(300).unwrap();
        let total = price.times(Quantity::new(3).unwrap()).unwrap();
        assert_eq!(total.cents(), 900);
    }
}
