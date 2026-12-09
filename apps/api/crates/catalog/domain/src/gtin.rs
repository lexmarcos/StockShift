//! Manufacturer barcodes: GTIN-8, GTIN-12 (UPC-A), GTIN-13 (EAN-13) and
//! GTIN-14. Mirrored by `catalog_gtin_is_valid` (migration 0010).

use std::fmt;

use crate::CatalogRuleError;

const LENGTHS: [usize; 4] = [8, 12, 13, 14];

/// A barcode with a valid GTIN check digit. Digits only; surrounding
/// whitespace (scanners often send a trailing newline) is trimmed.
///
/// ```
/// let code = catalog_domain::Gtin::parse("4006381333931").unwrap();
/// assert_eq!(code.as_str(), "4006381333931");
/// assert!(catalog_domain::Gtin::parse("4006381333932").is_err());
/// ```
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Gtin(String);

impl Gtin {
    pub fn parse(raw: &str) -> Result<Self, CatalogRuleError> {
        let invalid = |reason| CatalogRuleError::InvalidBarcode {
            value: raw.to_owned(),
            reason,
        };
        let code = raw.trim();
        if !code.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid("expected digits only"));
        }
        if !LENGTHS.contains(&code.len()) {
            return Err(invalid("expected 8, 12, 13 or 14 digits"));
        }
        if !has_valid_check_digit(code) {
            return Err(invalid("check digit does not match (GTIN)"));
        }
        Ok(Self(code.to_owned()))
    }

    /// The code as written (8, 12, 13 or 14 digits).
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Identity of the code: left-padded with zeros to 14 digits, which
    /// keeps the check digit valid. A UPC-A read as 12 digits and the same
    /// code written as a 13-digit EAN are one barcode. Mirrored by the
    /// generated column `variant_barcodes.gtin14` (migration 0011).
    ///
    /// ```
    /// let upc = catalog_domain::Gtin::parse("036000291452").unwrap();
    /// let ean = catalog_domain::Gtin::parse("0036000291452").unwrap();
    /// assert_eq!(upc.gtin14(), ean.gtin14());
    /// assert_eq!(upc.gtin14(), "00036000291452");
    /// ```
    pub fn gtin14(&self) -> String {
        format!("{:0>14}", self.0)
    }
}

impl fmt::Debug for Gtin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Gtin({})", self.0)
    }
}

/// Weights 3, 1, 3, … from the digit left of the check digit, for every
/// length; the check digit brings the weighted sum to a multiple of 10.
fn has_valid_check_digit(code: &str) -> bool {
    let mut digits = code.bytes().rev().map(|b| u32::from(b - b'0'));
    let Some(check) = digits.next() else {
        return false;
    };
    let sum: u32 = digits
        .enumerate()
        .map(|(i, d)| if i.is_multiple_of(2) { d * 3 } else { d })
        .sum();
    (10 - sum % 10) % 10 == check
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_known_codes_of_every_length() {
        for code in [
            "73513537",
            "036000291452",
            "4006381333931",
            "10012345678902",
        ] {
            assert!(Gtin::parse(code).is_ok(), "{code}");
        }
    }

    #[test]
    fn trims_but_rejects_inner_non_digits() {
        assert_eq!(Gtin::parse(" 73513537\n").unwrap().as_str(), "73513537");
        assert!(Gtin::parse("7351 3537").is_err());
        assert!(Gtin::parse("٧٣٥١٣٥٣٧").is_err(), "non-ASCII digits");
    }

    #[test]
    fn rejects_other_lengths_with_the_expected_shape() {
        let error = Gtin::parse("1234567").unwrap_err();
        assert_eq!(
            error.to_string(),
            "barcode \"1234567\" is invalid: expected 8, 12, 13 or 14 digits"
        );
    }
}
