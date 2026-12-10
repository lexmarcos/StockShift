//! Net content printed on a package ("100 ml", "7,5 g", "3 un"). It is a
//! catalog attribute, never stock math: it becomes a variant's label.

use crate::{CatalogRuleError, VariantLabel};

/// Above this the reading is a misread digit, not a product (100 l / 100 kg).
pub const MAX_NET_CONTENT: f64 = 100_000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NetUnit {
    Milliliters,
    Grams,
    Units,
}

impl NetUnit {
    /// The unit as printed in a label: "ml", "g", "un".
    pub const fn symbol(self) -> &'static str {
        match self {
            Self::Milliliters => "ml",
            Self::Grams => "g",
            Self::Units => "un",
        }
    }
}

/// A positive amount in ml, g or whole units, in hundredths (7,5 g = 750).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NetContent {
    hundredths: u64,
    unit: NetUnit,
}

impl NetContent {
    /// Accepts a finite amount in (0, 100 000], rounded to two decimals;
    /// units ("un") must be whole.
    ///
    /// ```
    /// use catalog_domain::{NetContent, NetUnit};
    /// assert_eq!(NetContent::new(7.5, NetUnit::Grams).unwrap().label().as_str(), "7,5 g");
    /// assert!(NetContent::new(1.5, NetUnit::Units).is_err());
    /// assert!(NetContent::new(0.0, NetUnit::Milliliters).is_err());
    /// ```
    pub fn new(amount: f64, unit: NetUnit) -> Result<Self, CatalogRuleError> {
        let invalid = |reason| CatalogRuleError::InvalidNetContent {
            amount: amount.to_string(),
            unit: unit.symbol(),
            reason,
        };
        if !amount.is_finite() || amount <= 0.0 || amount > MAX_NET_CONTENT {
            return Err(invalid("expected a number above 0 and at most 100000"));
        }
        if unit == NetUnit::Units && amount.fract() != 0.0 {
            return Err(invalid("units must be a whole number"));
        }
        let hundredths = hundredths_of(amount).ok_or_else(|| invalid("rounds to 0"))?;
        Ok(Self { hundredths, unit })
    }

    /// The variant label: Brazilian decimal comma, no thousands separator,
    /// no trailing zeros ("100 ml", "7,5 g", "0,25 g", "3 un").
    pub fn label(self) -> VariantLabel {
        let whole = self.hundredths / 100;
        let cents = self.hundredths % 100;
        let number = match (cents, cents % 10) {
            (0, _) => whole.to_string(),
            (_, 0) => format!("{whole},{}", cents / 10),
            _ => format!("{whole},{cents:02}"),
        };
        VariantLabel::from_net_content(format!("{number} {}", self.unit.symbol()))
    }
}

/// `amount` × 100, rounded; `None` when that is 0. The caller bounds
/// `amount` to (0, 100 000], so the cast can't overflow or go negative.
fn hundredths_of(amount: f64) -> Option<u64> {
    let scaled = (amount * 100.0).round();
    // In range by that bound: 1..=10 000 000, exact in an f64.
    (scaled >= 1.0).then_some(scaled as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn label(amount: f64, unit: NetUnit) -> String {
        NetContent::new(amount, unit)
            .unwrap()
            .label()
            .as_str()
            .to_owned()
    }

    #[test]
    fn labels_use_a_decimal_comma_and_drop_trailing_zeros() {
        assert_eq!(label(100.0, NetUnit::Milliliters), "100 ml");
        assert_eq!(label(7.5, NetUnit::Grams), "7,5 g");
        assert_eq!(label(0.25, NetUnit::Grams), "0,25 g");
        assert_eq!(label(1000.0, NetUnit::Milliliters), "1000 ml");
        assert_eq!(label(3.0, NetUnit::Units), "3 un");
        assert_eq!(label(2.999, NetUnit::Grams), "3 g");
    }

    #[test]
    fn impossible_amounts_are_rejected() {
        for amount in [f64::NAN, f64::INFINITY, -1.0, 0.0, 0.004, 100_000.5] {
            assert!(NetContent::new(amount, NetUnit::Grams).is_err(), "{amount}");
        }
        assert!(NetContent::new(100_000.0, NetUnit::Grams).is_ok());
    }
}
