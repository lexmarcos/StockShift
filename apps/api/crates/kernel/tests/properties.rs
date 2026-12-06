//! Property tests: each states a rule that must hold for ANY input, and
//! proptest searches thousands of inputs (and shrinks) to break it.

use kernel::{Money, MoneyError, Quantity, QuantityError};
use proptest::prelude::*;

/// Builds Money for generated cents already constrained to be valid.
fn money(cents: i64) -> Result<Money, TestCaseError> {
    Money::from_cents(cents).map_err(|error| TestCaseError::fail(error.to_string()))
}

/// `any::<i64>()` almost never yields 0 or ±1, which is exactly where
/// validation bugs live (a `< 0` vs `<= 0` slip passed 256 random cases).
fn edge_biased_i64() -> impl Strategy<Value = i64> {
    prop_oneof![
        prop::sample::select(vec![
            0,
            1,
            -1,
            2,
            -2,
            i64::MIN,
            i64::MAX,
            i64::MIN + 1,
            i64::MAX - 1
        ]),
        -1_000i64..=1_000,
        any::<i64>(),
    ]
}

fn quantity(units: i64) -> Result<Quantity, TestCaseError> {
    Quantity::new(units).map_err(|error| TestCaseError::fail(error.to_string()))
}

proptest! {
    #[test]
    fn quantity_accepts_exactly_the_positive_values(value in edge_biased_i64()) {
        let parsed = Quantity::new(value);
        if value > 0 {
            prop_assert_eq!(parsed.map(Quantity::value), Ok(value));
        } else {
            prop_assert_eq!(parsed, Err(QuantityError::NotPositive(value)));
        }
    }

    #[test]
    fn quantity_json_round_trips_and_never_admits_invalid(value in edge_biased_i64()) {
        let parsed: Result<Quantity, _> = serde_json::from_str(&value.to_string());
        prop_assert_eq!(parsed.is_ok(), value > 0);
        if let Ok(parsed) = parsed {
            prop_assert_eq!(serde_json::to_string(&parsed).ok(), Some(value.to_string()));
        }
    }

    #[test]
    fn money_accepts_exactly_the_non_negative_values(cents in edge_biased_i64()) {
        prop_assert_eq!(Money::from_cents(cents).is_ok(), cents >= 0);
    }

    #[test]
    fn money_json_never_admits_negative_cents(cents in edge_biased_i64()) {
        let parsed: Result<Money, _> = serde_json::from_str(&cents.to_string());
        prop_assert_eq!(parsed.is_ok(), cents >= 0);
    }

    #[test]
    fn money_plus_is_exact_or_reports_overflow(a in 0..=i64::MAX, b in 0..=i64::MAX) {
        let sum = money(a)?.plus(money(b)?);
        match a.checked_add(b) {
            Some(expected) => prop_assert_eq!(sum.map(Money::cents), Ok(expected)),
            None => prop_assert_eq!(sum, Err(MoneyError::Overflow { left: a, right: b })),
        }
    }

    #[test]
    fn money_plus_is_commutative(a in 0..=i64::MAX, b in 0..=i64::MAX) {
        let left = money(a)?.plus(money(b)?).map(Money::cents).ok();
        let right = money(b)?.plus(money(a)?).map(Money::cents).ok();
        prop_assert_eq!(left, right);
    }

    #[test]
    fn money_times_is_exact_or_reports_overflow(cents in 0..=i64::MAX, units in 1..=i64::MAX) {
        let total = money(cents)?.times(quantity(units)?);
        match cents.checked_mul(units) {
            Some(expected) => prop_assert_eq!(total.map(Money::cents), Ok(expected)),
            None => {
                let overflowed = matches!(total, Err(MoneyError::Overflow { .. }));
                prop_assert!(overflowed, "expected overflow error, got {:?}", total);
            }
        }
    }
}
