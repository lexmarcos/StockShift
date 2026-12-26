//! A variant's net content as printed on its package: perfumes and lotions
//! by volume ("Kaiak 100 ml"), creams and lipsticks by weight ("Batom 3,5 g").
//! Stored exactly, never as a float: an integer count of tenths of the unit
//! (3,5 g = 35) plus the unit. Mirrored by migration 0030's CHECKs on
//! `variants.net_content_tenths` / `net_content_unit` (test-checked).

use crate::CatalogRuleError;

/// 100 000 g or ml (100 kg / 100 l) in tenths: far above anything a reseller
/// sells, low enough to catch a typo in the wrong unit.
pub const MAX_NET_CONTENT_TENTHS: i32 = 1_000_000;

/// What a decimal such as 3.3 may drift from its tenths as an `f64`; far
/// below the 0.1 tenths of a second decimal place.
const DECIMAL_NOISE: f64 = 1e-6;

/// The units a package's net content is printed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NetContentUnit {
    Grams,
    Milliliters,
}

impl NetContentUnit {
    /// The code stored and sent: "g" or "ml".
    ///
    /// ```
    /// assert_eq!(catalog_domain::NetContentUnit::Milliliters.code(), "ml");
    /// ```
    pub const fn code(self) -> &'static str {
        match self {
            Self::Grams => "g",
            Self::Milliliters => "ml",
        }
    }

    /// The unit with this exact code; anything else ("G", "kg") is refused.
    ///
    /// ```
    /// use catalog_domain::NetContentUnit;
    /// assert_eq!(NetContentUnit::parse("g").unwrap(), NetContentUnit::Grams);
    /// assert!(NetContentUnit::parse("kg").is_err());
    /// ```
    pub fn parse(code: &str) -> Result<Self, CatalogRuleError> {
        [Self::Grams, Self::Milliliters]
            .into_iter()
            .find(|unit| unit.code() == code)
            .ok_or_else(|| CatalogRuleError::InvalidNetContentUnit {
                value: code.to_owned(),
            })
    }
}

/// An amount of 0,1 to 100 000 in one unit, kept in tenths: amount and
/// unit exist together or not at all (`Option<VariantNetContent>`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VariantNetContent {
    tenths: i32,
    unit: NetContentUnit,
}

impl VariantNetContent {
    /// Accepts 1..=1_000_000 tenths (0,1 to 100 000).
    ///
    /// ```
    /// use catalog_domain::{NetContentUnit, VariantNetContent};
    /// let lipstick = VariantNetContent::new(35, NetContentUnit::Grams).unwrap();
    /// assert_eq!(lipstick.tenths(), 35);
    /// assert!(VariantNetContent::new(0, NetContentUnit::Milliliters).is_err());
    /// ```
    pub fn new(tenths: i64, unit: NetContentUnit) -> Result<Self, CatalogRuleError> {
        i32::try_from(tenths)
            .ok()
            .filter(|t| (1..=MAX_NET_CONTENT_TENTHS).contains(t))
            .map(|tenths| Self { tenths, unit })
            .ok_or(CatalogRuleError::InvalidNetContentAmount { value: tenths })
    }

    /// An amount read as a decimal number (a photo reading's 7.5 g), kept only
    /// when it is exactly a number of tenths in range: 0.25 g is `None`, never
    /// rounded to another size.
    ///
    /// ```
    /// use catalog_domain::{NetContentUnit, VariantNetContent};
    /// let cream = VariantNetContent::from_decimal(7.5, NetContentUnit::Grams).unwrap();
    /// assert_eq!(cream.tenths(), 75);
    /// assert!(VariantNetContent::from_decimal(0.25, NetContentUnit::Grams).is_none());
    /// ```
    pub fn from_decimal(amount: f64, unit: NetContentUnit) -> Option<Self> {
        let scaled = amount * 10.0;
        let tenths = scaled.round();
        // False for NaN and infinities too.
        let exact = (scaled - tenths).abs() < DECIMAL_NOISE;
        // Past an i64 the cast saturates, and `new` refuses it.
        exact.then(|| Self::new(tenths as i64, unit).ok()).flatten()
    }

    /// The two stored columns read back: both set, or both null (none).
    ///
    /// ```
    /// use catalog_domain::VariantNetContent;
    /// assert!(VariantNetContent::from_stored(None, None).unwrap().is_none());
    /// assert!(VariantNetContent::from_stored(Some(1000), Some("ml")).unwrap().is_some());
    /// assert!(VariantNetContent::from_stored(Some(1000), None).is_err());
    /// ```
    pub fn from_stored(
        tenths: Option<i32>,
        unit: Option<&str>,
    ) -> Result<Option<Self>, CatalogRuleError> {
        match (tenths, unit) {
            (None, None) => Ok(None),
            (Some(tenths), Some(unit)) => {
                Self::new(i64::from(tenths), NetContentUnit::parse(unit)?).map(Some)
            }
            (Some(_), None) => Err(CatalogRuleError::NetContentHalfSet { missing: "unit" }),
            (None, Some(_)) => Err(CatalogRuleError::NetContentHalfSet {
                missing: "amount_tenths",
            }),
        }
    }

    pub fn tenths(self) -> i32 {
        self.tenths
    }

    pub fn unit(self) -> NetContentUnit {
        self.unit
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_range_is_a_tenth_to_one_hundred_thousand() {
        for tenths in [1, 35, 1_000, 1_000_000] {
            assert!(VariantNetContent::new(tenths, NetContentUnit::Grams).is_ok());
        }
        for tenths in [i64::MIN, -1, 0, 1_000_001, i64::from(i32::MAX) + 1] {
            let error = VariantNetContent::new(tenths, NetContentUnit::Grams).unwrap_err();
            assert!(
                error.to_string().ends_with(&format!("got {tenths}")),
                "{error}"
            );
        }
    }

    #[test]
    fn units_are_exactly_g_or_ml() {
        assert_eq!(
            NetContentUnit::parse("ml").unwrap(),
            NetContentUnit::Milliliters
        );
        for code in ["G", "ML", "kg", "l", "un", "", " g"] {
            let error = NetContentUnit::parse(code).unwrap_err();
            assert!(error.to_string().contains(&format!("{code:?}")), "{error}");
        }
    }

    #[test]
    fn a_half_stored_value_names_the_missing_part() {
        let no_unit = VariantNetContent::from_stored(Some(35), None).unwrap_err();
        assert!(no_unit.to_string().contains("unit"), "{no_unit}");
        let no_amount = VariantNetContent::from_stored(None, Some("g")).unwrap_err();
        assert!(
            no_amount.to_string().contains("amount_tenths"),
            "{no_amount}"
        );
    }

    #[test]
    fn stored_values_go_through_the_same_rules() {
        assert!(VariantNetContent::from_stored(Some(0), Some("g")).is_err());
        assert!(VariantNetContent::from_stored(Some(35), Some("kg")).is_err());
        let read = VariantNetContent::from_stored(Some(35), Some("g"))
            .unwrap()
            .unwrap();
        assert_eq!((read.tenths(), read.unit()), (35, NetContentUnit::Grams));
    }
}
