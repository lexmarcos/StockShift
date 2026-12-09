//! Property tests: each states an inventory rule that must hold for ANY input.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test generators: a bad regex or setup must fail the test"
)]

use inventory_domain::{
    CODE_ALPHABET, MAX_UNITS_PER_ITEM, RawEntryItem, UnitCode, UnitCodeError, parse_entry_items,
    parse_expiry,
};
use proptest::prelude::*;
use time::{Date, Duration};

fn symbols() -> Vec<char> {
    CODE_ALPHABET.chars().collect()
}

/// Valid codes built from arbitrary OS-RNG-like bytes.
fn valid_code() -> impl Strategy<Value = UnitCode> {
    proptest::collection::vec(any::<u8>(), 16).prop_filter_map("too few usable bytes", |bytes| {
        UnitCode::from_entropy(&bytes)
    })
}

/// Hits 0, ±1, the type limits and the rule limits, where `<` vs `<=` slips live.
fn edge_biased_i64() -> impl Strategy<Value = i64> {
    prop_oneof![
        prop::sample::select(vec![
            0,
            1,
            -1,
            2,
            i64::MIN,
            i64::MAX,
            MAX_UNITS_PER_ITEM - 1,
            MAX_UNITS_PER_ITEM,
            MAX_UNITS_PER_ITEM + 1,
            i64::from(u16::MAX),
            i64::from(u16::MAX) + 1,
        ]),
        -1_000i64..=1_000,
        any::<i64>(),
    ]
}

fn item(quantity: i64, unit_cost_cents: i64) -> RawEntryItem<'static> {
    RawEntryItem {
        variant_id: uuid::Uuid::nil(),
        lot_code: None,
        expires_on: None,
        quantity,
        unit_cost_cents,
    }
}

proptest! {
    #[test]
    fn generated_codes_parse_back_as_themselves(code in valid_code()) {
        prop_assert_eq!(code.as_str().chars().count(), 7);
        prop_assert!(code.as_str().chars().all(|c| CODE_ALPHABET.contains(c)));
        prop_assert_eq!(UnitCode::parse(code.as_str()).unwrap(), code.clone());
        let scanned = format!(" {} ", code.qr_payload().to_lowercase());
        prop_assert_eq!(UnitCode::parse(&scanned).unwrap(), code);
    }

    /// Any single mistyped symbol is caught by the check character.
    #[test]
    fn one_wrong_symbol_never_passes(code in valid_code(), position in 0usize..7, shift in 1usize..31) {
        let alphabet = symbols();
        let mut chars: Vec<char> = code.as_str().chars().collect();
        let index = alphabet.iter().position(|c| *c == chars[position]).unwrap();
        chars[position] = alphabet[(index + shift) % 31];
        let typo: String = chars.into_iter().collect();
        prop_assert!(matches!(UnitCode::parse(&typo), Err(UnitCodeError::CheckFailed { .. })), "{}", typo);
    }

    /// Swapping two different symbols, adjacent or not, is caught too.
    #[test]
    fn swapped_symbols_never_pass(code in valid_code(), a in 0usize..7, b in 0usize..7) {
        let mut chars: Vec<char> = code.as_str().chars().collect();
        prop_assume!(chars[a] != chars[b]);
        chars.swap(a, b);
        let swapped: String = chars.into_iter().collect();
        prop_assert!(UnitCode::parse(&swapped).is_err(), "{}", swapped);
    }

    /// Whatever arrives, parsing never panics, and anything accepted is a
    /// bare upper-case code of the alphabet.
    #[test]
    fn parsing_any_text_is_safe(raw in "(?i)(ss1:)?[ 0-9a-z:\\PC]{0,10}") {
        if let Ok(code) = UnitCode::parse(&raw) {
            prop_assert_eq!(code.as_str().len(), 7);
            prop_assert!(code.as_str().chars().all(|c| CODE_ALPHABET.contains(c)));
        }
    }

    #[test]
    fn item_quantities_are_1_to_500(quantity in edge_biased_i64()) {
        let parsed = parse_entry_items(&[item(quantity, 0)]);
        prop_assert_eq!(parsed.is_ok(), (1..=MAX_UNITS_PER_ITEM).contains(&quantity), "{}", quantity);
    }

    #[test]
    fn unit_costs_are_never_negative(cost in edge_biased_i64()) {
        let parsed = parse_entry_items(&[item(1, cost)]);
        prop_assert_eq!(parsed.is_ok(), cost >= 0, "{}", cost);
    }

    /// Every date in the accepted range round-trips through `YYYY-MM-DD`.
    #[test]
    fn expiry_dates_round_trip(days in 0i64..73_000) {
        let date = Date::from_calendar_date(2000, time::Month::January, 1).unwrap() + Duration::days(days);
        let text = format!("{:04}-{:02}-{:02}", date.year(), u8::from(date.month()), date.day());
        let parsed = parse_expiry(&text);
        prop_assert_eq!(parsed.is_ok(), date.year() < 2200, "{}", text);
        if let Ok(parsed) = parsed {
            prop_assert_eq!(parsed, date);
        }
    }
}

#[test]
fn entries_need_1_to_100_items() {
    assert!(parse_entry_items(&[]).is_err());
    assert!(parse_entry_items(&vec![item(1, 0); 100]).is_ok());
    assert!(parse_entry_items(&vec![item(1, 0); 101]).is_err());
}

#[test]
fn expiry_dates_outside_the_range_or_malformed_are_refused() {
    for raw in [
        "1999-12-31",
        "2200-01-01",
        "2027-2-28",
        "2027-02-28T00:00",
        "",
        "2027-13-01",
    ] {
        assert!(parse_expiry(raw).is_err(), "{raw:?}");
    }
    assert!(parse_expiry("2000-01-01").is_ok());
    assert!(parse_expiry("2199-12-31").is_ok());
}
