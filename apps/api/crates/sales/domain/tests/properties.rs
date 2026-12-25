//! Property tests: each states a sales money or customer rule that must hold
//! for ANY input.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test generators: a bad regex or setup must fail the test"
)]

use kernel::Money;
use proptest::prelude::*;
use sales_domain::{
    Discount, MAX_PAYMENTS, PercentBasisPoints, Phone, RawPayment, RawTerms, SaleTotals,
    SalesRuleError, parse_payments, parse_refunds, profit_cents, settle_payments, settle_refunds,
};

/// Hits 0, ±1 and the type limits, where `<` vs `<=` slips live.
fn edge_biased_i64() -> impl Strategy<Value = i64> {
    prop_oneof![
        prop::sample::select(vec![
            0,
            1,
            -1,
            2,
            99,
            100,
            101,
            i64::MIN,
            i64::MAX,
            i64::MAX - 1
        ]),
        -1_000i64..=1_000,
        any::<i64>(),
    ]
}

/// Realistic cents (a reseller's prices), edges included.
fn cents() -> impl Strategy<Value = i64> {
    prop_oneof![
        prop::sample::select(vec![0, 1, 2, 4, 5, 9, 10, 99, 100, 101]),
        0i64..=10_000_000,
    ]
}

fn money(cents: i64) -> Money {
    Money::from_cents(cents).unwrap()
}

fn basis_points() -> impl Strategy<Value = u16> {
    prop_oneof![
        prop::sample::select(vec![0u16, 1, 49, 50, 51, 5_000, 9_999, 10_000]),
        0u16..=10_000,
    ]
}

proptest! {
    #[test]
    fn a_resolved_discount_never_exceeds_the_subtotal(
        subtotal in cents(),
        raw in edge_biased_i64(),
        bp in basis_points(),
    ) {
        let subtotal = money(subtotal);
        match Discount::cents(raw).and_then(|d| d.resolve(subtotal)) {
            Ok(discount) => prop_assert!(discount <= subtotal && raw == discount.cents()),
            Err(SalesRuleError::NegativeDiscount(_)) => prop_assert!(raw < 0),
            Err(SalesRuleError::DiscountOverSubtotal { .. }) => {
                prop_assert!(raw > subtotal.cents())
            }
            Err(other) => prop_assert!(false, "unexpected {other}"),
        }
        let percent = Discount::percent(f64::from(bp) / 100.0).unwrap();
        let discount = percent.resolve(subtotal).unwrap();
        prop_assert!(discount <= subtotal);
    }

    /// Half up to the cent: the exact value x = subtotal·bp/10000 becomes
    /// the integer n with n - 1/2 <= x < n + 1/2.
    #[test]
    fn a_percent_rounds_half_up_to_the_cent(amount in cents(), bp in basis_points()) {
        let percent = PercentBasisPoints::from_percent(f64::from(bp) / 100.0).unwrap();
        prop_assert_eq!(percent.basis_points(), bp);
        let n = i128::from(percent.of(money(amount)).cents());
        let exact_times_2 = 2 * i128::from(amount) * i128::from(bp); // 2x·10000
        prop_assert!((2 * n - 1) * 10_000 <= exact_times_2 && exact_times_2 < (2 * n + 1) * 10_000);
    }

    #[test]
    fn percents_with_more_than_two_decimals_or_out_of_range_are_refused(
        hundredths in -20_000i64..=20_000,
        extra in 1u8..=9,
    ) {
        let exact = hundredths as f64 / 100.0;
        let in_range = (0..=10_000).contains(&hundredths);
        prop_assert_eq!(PercentBasisPoints::from_percent(exact).is_ok(), in_range);
        let finer = exact + f64::from(extra) / 1_000.0;
        prop_assert!(PercentBasisPoints::from_percent(finer).is_err());
    }

    #[test]
    fn totals_are_the_subtotal_less_the_discount(
        prices in prop::collection::vec(cents(), 1..=200),
        bp in basis_points(),
    ) {
        let discount = Discount::percent(f64::from(bp) / 100.0).unwrap();
        let totals = SaleTotals::compute(prices.iter().copied().map(money), discount).unwrap();
        prop_assert_eq!(totals.subtotal.cents(), prices.iter().sum::<i64>());
        prop_assert_eq!(totals.total.cents(), totals.subtotal.cents() - totals.discount.cents());
        prop_assert!(totals.discount <= totals.subtotal);
    }

    #[test]
    fn payments_settle_exactly_their_sum(
        amounts in prop::collection::vec(1i64..=10_000_000, 0..=MAX_PAYMENTS),
        off in prop::sample::select(vec![-1i64, 1, 100]),
    ) {
        let raw: Vec<RawPayment<'_>> = amounts
            .iter()
            .map(|&amount_cents| RawPayment { method: "pix", amount_cents, installments: None, charge: None, card_installments: None })
            .collect();
        let payments = parse_payments(&raw).unwrap();
        let sum: i64 = amounts.iter().sum();
        prop_assert!(settle_payments(money(sum), &payments).is_ok());
        if let Ok(other) = Money::from_cents(sum + off) {
            prop_assert!(settle_payments(other, &payments).is_err());
            prop_assert!(settle_refunds(other, &parse_refunds(&raw).unwrap()).is_err());
        }
        prop_assert!(settle_refunds(money(sum), &parse_refunds(&raw).unwrap()).is_ok());
    }

    #[test]
    fn a_payment_is_positive_and_lists_hold_at_most_ten(
        amount in edge_biased_i64(),
        count in 0usize..=12,
    ) {
        let one = [RawPayment { method: "cash", amount_cents: amount, installments: None, charge: None, card_installments: None }];
        prop_assert_eq!(parse_payments(&one).is_ok(), amount > 0);
        let many = vec![RawPayment { method: "cash", amount_cents: 1, installments: None, charge: None, card_installments: None }; count];
        prop_assert_eq!(parse_payments(&many).is_ok(), count <= MAX_PAYMENTS);
    }

    #[test]
    fn profit_plus_cost_is_the_total(total in cents(), cost in cents()) {
        prop_assert_eq!(profit_cents(money(total), cost) + cost, total);
    }

    /// Any valid number, written with country code, trunk zero and
    /// punctuation, reads back as the same digits.
    #[test]
    fn phones_read_back_as_their_digits(
        number in "[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})",
        style in 0usize..4,
    ) {
        let (area, rest) = number.split_at(2);
        let written = match style {
            0 => number.clone(),
            1 => format!("+55 ({area}) {rest}"),
            2 => format!("0{area} {}-{}", &rest[..rest.len() - 4], &rest[rest.len() - 4..]),
            _ => format!("55{number}"),
        };
        let phone = Phone::parse(&written).unwrap();
        prop_assert_eq!(phone.as_str(), number.as_str());
    }

    #[test]
    fn phones_outside_the_shape_are_refused(number in "[0-9]{8,13}") {
        let valid = Phone::parse(&number).is_ok();
        let national = regex_like(&number);
        prop_assert!(!valid || national, "{number} accepted");
    }
}

/// Whether some reading of `digits` (as given, without 55, without a
/// trunk 0) has the national shape.
fn regex_like(digits: &str) -> bool {
    let candidates = [
        Some(digits),
        digits.strip_prefix("55"),
        digits.strip_prefix('0'),
        digits.strip_prefix("55").and_then(|d| d.strip_prefix('0')),
    ];
    candidates.into_iter().flatten().any(|d| {
        let b = d.as_bytes();
        b.len() >= 3
            && b[..2].iter().all(|c| (b'1'..=b'9').contains(c))
            && ((b[2] == b'9' && b.len() == 11) || ((b'2'..=b'5').contains(&b[2]) && b.len() == 10))
    })
}

/// Fiado (since migration 0024) needs its terms, takes at most one row and
/// is never a refund (no store credit).
#[test]
fn fiado_needs_its_terms_and_is_never_a_refund() {
    let terms = Some(RawTerms {
        count: 2,
        first_due_on: "2027-01-10",
    });
    let row = |method, installments| RawPayment {
        method,
        amount_cents: 100,
        installments,
        charge: None,
        card_installments: None,
    };
    assert_eq!(
        parse_payments(&[row("fiado", None)])
            .unwrap_err()
            .to_string(),
        "payments[0].installments is required for fiado: {count, first_due_on}"
    );
    assert_eq!(
        parse_payments(&[row("pix", terms)])
            .unwrap_err()
            .to_string(),
        "payments[0].installments only goes with method fiado"
    );
    assert_eq!(
        parse_payments(&[row("fiado", terms), row("fiado", terms)])
            .unwrap_err()
            .to_string(),
        "payments has 2 fiado rows; put the whole fiado amount in one"
    );
    assert!(parse_payments(&[row("pix", None), row("fiado", terms)]).is_ok());
    assert!(
        parse_refunds(&[row("fiado", terms)]).is_err(),
        "no store credit"
    );
    assert!(parse_refunds(&[row("pix", terms)]).is_err());
}
