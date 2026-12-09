//! Variant rules: weight, sale price, and which label sets a product's
//! active variants may have. The label rules are also enforced by the
//! database (migration 0010: a partial unique index and a deferred trigger),
//! so no write path can bypass them; these functions give field-level 422s
//! before anything is written.

use std::collections::BTreeSet;

use kernel::Money;

use crate::{CatalogRuleError, Gtin, VariantLabel};

/// 1 t: far above anything a reseller ships, low enough to catch typos in
/// the wrong unit. Mirrored by a CHECK.
pub const MAX_WEIGHT_GRAMS: i32 = 1_000_000;
/// Per create request; keeps one request's work bounded.
pub const MAX_VARIANTS_PER_PRODUCT: usize = 50;

/// Net weight in grams, 1..=1_000_000.
///
/// ```
/// assert_eq!(catalog_domain::WeightGrams::parse(250).unwrap().grams(), 250);
/// assert!(catalog_domain::WeightGrams::parse(0).is_err());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WeightGrams(i32);

impl WeightGrams {
    pub fn parse(value: i64) -> Result<Self, CatalogRuleError> {
        i32::try_from(value)
            .ok()
            .filter(|grams| (1..=MAX_WEIGHT_GRAMS).contains(grams))
            .map(Self)
            .ok_or(CatalogRuleError::InvalidWeight { value })
    }

    pub fn grams(self) -> i32 {
        self.0
    }
}

/// Sale price in cents: any amount >= 0 (free pricing).
///
/// ```
/// assert_eq!(catalog_domain::sale_price(0).unwrap().cents(), 0);
/// assert!(catalog_domain::sale_price(-1).is_err());
/// ```
pub fn sale_price(cents: i64) -> Result<Money, CatalogRuleError> {
    Money::from_cents(cents).map_err(|_| CatalogRuleError::InvalidPrice { value: cents })
}

/// The labels a product's ACTIVE variants may carry: one variant may go
/// unlabeled; with two or more, every one needs a label, distinct ignoring
/// case.
///
/// ```
/// use catalog_domain::{VariantLabel, check_active_labels};
/// let ml = VariantLabel::parse_optional(Some("50 ml")).unwrap();
/// assert!(check_active_labels(&[None]).is_ok());
/// assert!(check_active_labels(&[ml.as_ref(), None]).is_err());
/// ```
pub fn check_active_labels(labels: &[Option<&VariantLabel>]) -> Result<(), CatalogRuleError> {
    if labels.len() < 2 {
        return Ok(());
    }
    let mut seen = BTreeSet::new();
    for label in labels {
        let Some(label) = label else {
            return Err(CatalogRuleError::Variants(
                "a product with 2 or more variants needs a label on every variant".to_owned(),
            ));
        };
        if !seen.insert(label.fold_key()) {
            return Err(CatalogRuleError::Variants(format!(
                "variant label {:?} is used twice; labels must differ (ignoring case)",
                label.as_str()
            )));
        }
    }
    Ok(())
}

/// The variants of a product being created: 1 to 50, label rules as for
/// active variants, and no barcode listed twice.
pub fn check_new_variants(
    labels: &[Option<&VariantLabel>],
    barcodes: &[&Gtin],
) -> Result<(), CatalogRuleError> {
    if labels.is_empty() || labels.len() > MAX_VARIANTS_PER_PRODUCT {
        return Err(CatalogRuleError::Variants(format!(
            "variants: expected 1 to {MAX_VARIANTS_PER_PRODUCT}, got {}",
            labels.len()
        )));
    }
    check_active_labels(labels)?;
    check_distinct_barcodes(barcodes)
}

/// A barcode identifies one variant, so one request can't list it twice,
/// in any spelling (compared as GTIN-14).
pub fn check_distinct_barcodes(barcodes: &[&Gtin]) -> Result<(), CatalogRuleError> {
    let mut seen = BTreeSet::new();
    match barcodes.iter().find(|code| !seen.insert(code.gtin14())) {
        Some(code) => Err(CatalogRuleError::InvalidBarcode {
            value: code.as_str().to_owned(),
            reason: "listed more than once in this request",
        }),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn label(raw: &str) -> Option<VariantLabel> {
        VariantLabel::parse_optional(Some(raw)).unwrap()
    }

    #[test]
    fn labels_differing_only_in_case_collide() {
        let (a, b) = (label("M"), label("m"));
        assert!(check_active_labels(&[a.as_ref(), b.as_ref()]).is_err());
    }

    #[test]
    fn new_products_need_between_one_and_fifty_variants() {
        assert!(check_new_variants(&[], &[]).is_err());
        let fifty: Vec<Option<VariantLabel>> = (0..51).map(|i| label(&i.to_string())).collect();
        let refs: Vec<Option<&VariantLabel>> = fifty.iter().map(Option::as_ref).collect();
        assert!(check_new_variants(refs.get(..50).unwrap(), &[]).is_ok());
        assert!(check_new_variants(&refs, &[]).is_err());
    }

    #[test]
    fn two_spellings_of_one_barcode_are_one_barcode() {
        let upc = Gtin::parse("036000291452").unwrap();
        let ean = Gtin::parse("0036000291452").unwrap();
        assert!(check_distinct_barcodes(&[&upc, &ean]).is_err());
    }

    #[test]
    fn a_barcode_listed_twice_is_rejected() {
        let code = Gtin::parse("73513537").unwrap();
        let error = check_new_variants(&[None], &[&code, &code]).unwrap_err();
        assert!(error.to_string().contains("73513537"), "{error}");
    }
}
