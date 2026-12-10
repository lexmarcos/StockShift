//! Net content labels: any accepted amount gives a valid variant label in
//! the Brazilian style that reads back as the same amount.

#![allow(
    clippy::unwrap_used,
    reason = "property test: a failed parse must fail the case"
)]

use catalog_domain::{MAX_NET_CONTENT, NetContent, NetUnit, VariantLabel};
use proptest::prelude::*;

fn unit() -> impl Strategy<Value = NetUnit> {
    prop_oneof![
        Just(NetUnit::Milliliters),
        Just(NetUnit::Grams),
        Just(NetUnit::Units)
    ]
}

/// Edges first: the smallest amount that survives rounding, whole numbers,
/// the maximum, then anything in range.
fn amount() -> impl Strategy<Value = f64> {
    prop_oneof![
        Just(0.006),
        Just(0.01),
        Just(1.0),
        Just(MAX_NET_CONTENT),
        (1u32..=100_000).prop_map(f64::from),
        0.006f64..=MAX_NET_CONTENT,
    ]
}

/// "7,5 g" → 7.5.
fn read_back(label: &str) -> f64 {
    let number = label.split(' ').next().unwrap();
    number.replace(',', ".").parse().unwrap()
}

proptest! {
    #[test]
    fn every_label_is_a_valid_variant_label_that_reads_back(amount in amount(), unit in unit()) {
        let amount = if unit == NetUnit::Units { amount.round().max(1.0) } else { amount };
        let label = NetContent::new(amount, unit).unwrap().label();
        let text = label.as_str();

        let reparsed = VariantLabel::parse_optional(Some(text)).unwrap().unwrap();
        prop_assert_eq!(reparsed.as_str(), text);
        prop_assert!(text.ends_with(&format!(" {}", unit.symbol())), "{}", text);
        prop_assert!(!text.contains('.'), "decimal point in {}", text);
        prop_assert!((read_back(text) - amount).abs() <= 0.005 + f64::EPSILON * amount, "{} vs {}", text, amount);
    }

    #[test]
    fn amounts_outside_the_range_are_refused(amount in prop_oneof![
        Just(0.0), Just(-0.0), Just(f64::NAN), Just(f64::INFINITY), Just(f64::NEG_INFINITY),
        -1e9f64..=0.0, (MAX_NET_CONTENT + 0.01)..1e12,
    ], unit in unit()) {
        prop_assert!(NetContent::new(amount, unit).is_err());
    }
}
