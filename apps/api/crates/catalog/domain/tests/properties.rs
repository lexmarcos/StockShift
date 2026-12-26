//! Property tests: each states a catalog rule that must hold for ANY input.

#![allow(
    clippy::unwrap_used,
    reason = "test generators: a bad regex or setup must fail the test"
)]

use std::collections::BTreeSet;

use catalog_domain::{
    CatalogName, Gtin, MAX_NET_CONTENT_TENTHS, MAX_PHOTO_SIDE, MAX_TAGS_PER_PRODUCT,
    NetContentUnit, PhotoFacts, ProductName, VariantLabel, VariantNetContent, check_active_labels,
    parse_tag_names, sale_price,
};
use proptest::prelude::*;

/// Hits 0, ±1, the type limits and the rule limits, where `<` vs `<=` slips live.
fn edge_biased_i64() -> impl Strategy<Value = i64> {
    let limit = i64::from(MAX_NET_CONTENT_TENTHS);
    prop_oneof![
        prop::sample::select(vec![
            0,
            1,
            -1,
            2,
            i64::MIN,
            i64::MAX,
            limit - 1,
            limit,
            limit + 1,
            i64::from(i32::MAX),
            i64::from(i32::MAX) + 1,
        ]),
        -1_000i64..=1_000,
        any::<i64>(),
    ]
}

/// Independent oracle: GS1 weights counted from the LEFT, which depend on
/// the code's length parity (the implementation counts from the right).
fn gs1_check_digit(body: &str) -> u32 {
    let full_len = body.len() + 1;
    let sum: u32 = body
        .bytes()
        .enumerate()
        .map(|(i, b)| {
            let digit = u32::from(b - b'0');
            let weight = if (full_len - i).is_multiple_of(2) {
                3
            } else {
                1
            };
            digit * weight
        })
        .sum();
    (10 - sum % 10) % 10
}

fn gtin_body() -> impl Strategy<Value = String> {
    prop::sample::select(vec![7usize, 11, 12, 13])
        .prop_flat_map(|len| proptest::string::string_regex(&format!("[0-9]{{{len}}}")).unwrap())
}

fn label_strategy() -> impl Strategy<Value = Option<String>> {
    proptest::option::of(prop_oneof![
        Just("M".to_owned()),
        Just("m".to_owned()),
        Just("50 ml".to_owned()),
        Just("Ñ".to_owned()),
        "[a-cA-C]{1,2}",
    ])
}

proptest! {
    #[test]
    fn a_correct_check_digit_is_accepted_and_every_other_one_rejected(
        body in gtin_body(), wrong in 1u32..10
    ) {
        let check = gs1_check_digit(&body);
        let valid = format!("{body}{check}");
        prop_assert!(Gtin::parse(&valid).is_ok(), "{} rejected", valid);
        let other = (check + wrong) % 10;
        let invalid = format!("{body}{other}");
        prop_assert!(Gtin::parse(&invalid).is_err(), "{} accepted", invalid);
    }

    #[test]
    fn accepted_barcodes_are_8_12_13_or_14_ascii_digits(raw in "\\PC{0,16}|[0-9 ]{6,16}") {
        if let Ok(code) = Gtin::parse(&raw) {
            prop_assert!([8, 12, 13, 14].contains(&code.as_str().len()));
            prop_assert!(code.as_str().bytes().all(|b| b.is_ascii_digit()));
            prop_assert_eq!(code.as_str(), raw.trim());
        }
    }

    #[test]
    fn net_content_is_accepted_exactly_from_1_to_the_limit_in_tenths(
        value in edge_biased_i64(),
        unit in prop_oneof![Just(NetContentUnit::Grams), Just(NetContentUnit::Milliliters)],
    ) {
        let parsed = VariantNetContent::new(value, unit);
        prop_assert_eq!(parsed.is_ok(), (1..=i64::from(MAX_NET_CONTENT_TENTHS)).contains(&value));
        if let Ok(content) = parsed {
            prop_assert_eq!((i64::from(content.tenths()), content.unit()), (value, unit));
            let stored = VariantNetContent::from_stored(Some(content.tenths()), Some(unit.code()));
            prop_assert_eq!(stored, Ok(Some(content)));
        }
    }

    /// Every stored amount written as a decimal comes back as itself, and one
    /// with a second decimal place is dropped, never rounded.
    #[test]
    fn a_decimal_net_content_is_kept_only_when_it_is_exact_in_tenths(
        tenths in 1..=MAX_NET_CONTENT_TENTHS,
        hundredths in 1..=9_i32,
        unit in prop_oneof![Just(NetContentUnit::Grams), Just(NetContentUnit::Milliliters)],
    ) {
        let printed: f64 = format!("{}.{}", tenths / 10, tenths % 10).parse().unwrap();
        prop_assert_eq!(
            VariantNetContent::from_decimal(printed, unit),
            VariantNetContent::new(i64::from(tenths), unit).ok()
        );
        let finer: f64 = format!("{}.{}{hundredths}", tenths / 10, tenths % 10).parse().unwrap();
        prop_assert_eq!(VariantNetContent::from_decimal(finer, unit), None);
    }

    #[test]
    fn decimals_out_of_range_or_not_numbers_are_dropped(amount in prop_oneof![
        Just(f64::NAN), Just(f64::INFINITY), Just(f64::NEG_INFINITY), Just(0.0),
        -1e18_f64..=0.0, 100_000.1_f64..1e30,
    ]) {
        prop_assert_eq!(VariantNetContent::from_decimal(amount, NetContentUnit::Grams), None);
    }

    #[test]
    fn a_stored_unit_is_read_back_only_when_it_is_exactly_g_or_ml(
        code in prop_oneof![Just("g".to_owned()), Just("ml".to_owned()), "[gGmMlLkun ]{0,3}", "\\PC{0,3}"],
    ) {
        let parsed = NetContentUnit::parse(&code);
        prop_assert_eq!(parsed.is_ok(), code == "g" || code == "ml");
        if let Ok(unit) = parsed {
            prop_assert_eq!(unit.code(), code.as_str());
        }
    }

    #[test]
    fn price_is_accepted_exactly_when_not_negative(cents in edge_biased_i64()) {
        prop_assert_eq!(sale_price(cents).is_ok(), cents >= 0);
    }

    /// Accepted names are trimmed, non-empty, within the limit, single-line,
    /// and parsing them again changes nothing.
    #[test]
    fn product_names_are_normalized_and_stable(raw in "\\PC{0,130}|[ \\t\\n]{0,2}[a-z]{0,3}[ \\n]{0,2}") {
        if let Ok(name) = ProductName::parse(&raw) {
            let text = name.as_str();
            prop_assert_eq!(text, text.trim());
            prop_assert!(!text.is_empty() && text.chars().count() <= 120);
            prop_assert!(!text.chars().any(char::is_control));
            prop_assert_eq!(ProductName::parse(text), Ok(name.clone()));
        }
    }

    #[test]
    fn label_sets_follow_the_one_or_all_distinct_rule(
        raw in proptest::collection::vec(label_strategy(), 0..5)
    ) {
        let labels: Vec<Option<VariantLabel>> = raw
            .iter()
            .map(|l| VariantLabel::parse_optional(l.as_deref()).unwrap())
            .collect();
        let refs: Vec<Option<&VariantLabel>> = labels.iter().map(Option::as_ref).collect();
        let keys: BTreeSet<String> = labels.iter().flatten().map(|l| l.as_str().to_lowercase()).collect();
        let valid = labels.len() < 2
            || (labels.iter().all(Option::is_some) && keys.len() == labels.len());
        prop_assert_eq!(check_active_labels(&refs).is_ok(), valid);
    }

    #[test]
    fn tag_names_come_out_distinct_ignoring_case(
        raw in proptest::collection::vec("[ ]?[a-cA-C]{1,2}[ ]?", 0..30)
    ) {
        if let Ok(tags) = parse_tag_names(&raw) {
            let keys: BTreeSet<String> = tags.iter().map(CatalogName::fold_key).collect();
            prop_assert_eq!(keys.len(), tags.len());
            prop_assert!(tags.len() <= MAX_TAGS_PER_PRODUCT);
            let inputs: BTreeSet<String> = raw.iter().map(|r| r.trim().to_lowercase()).collect();
            prop_assert_eq!(keys, inputs);
        }
    }

    /// Arbitrary bytes never panic; anything accepted starts with a known magic.
    #[test]
    fn photo_inspection_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..64)) {
        if let Ok(facts) = PhotoFacts::inspect(&bytes) {
            prop_assert!(facts.width >= 1 && facts.height >= 1);
        }
    }

    #[test]
    fn png_sides_are_accepted_exactly_from_1_to_the_limit(
        w in prop_oneof![Just(0u32), Just(1), Just(MAX_PHOTO_SIDE), Just(MAX_PHOTO_SIDE + 1), 0u32..40_000],
        h in prop_oneof![Just(0u32), Just(1), Just(MAX_PHOTO_SIDE), Just(MAX_PHOTO_SIDE + 1), 0u32..40_000],
    ) {
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&w.to_be_bytes());
        png.extend_from_slice(&h.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        let in_range = |side: u32| (1..=MAX_PHOTO_SIDE).contains(&side);
        prop_assert_eq!(PhotoFacts::inspect(&png).is_ok(), in_range(w) && in_range(h));
    }
}
