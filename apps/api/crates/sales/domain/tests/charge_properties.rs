//! Property tests of card charges: what may be charged, which payment rows
//! name one, and the exact shapes the public return takes.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test generators: a bad regex or setup must fail the test"
)]

use proptest::prelude::*;
use sales_domain::{
    ChargeStatus, ChargeTerms, ORDER_REF_ENTROPY_BYTES, OrderRef, RawPayment, ReturnCodes,
    parse_payments, parse_received, parse_refunds,
};
use uuid::Uuid;

/// Around every multiple of 1.00 a count of installments needs.
fn charge_cents() -> impl Strategy<Value = i64> {
    prop_oneof![
        (0i64..=13, -1i64..=1).prop_map(|(n, off)| n * 100 + off),
        prop::sample::select(vec![i64::MIN, -100, i64::MAX]),
        any::<i64>(),
    ]
}

fn count() -> impl Strategy<Value = i64> {
    prop_oneof![
        -1i64..=14,
        prop::sample::select(vec![i64::MIN, i64::MAX, 256, 257])
    ]
}

fn method() -> impl Strategy<Value = &'static str> {
    prop::sample::select(vec![
        "debit_card",
        "credit_card",
        "pix",
        "cash",
        "fiado",
        "credit",
    ])
}

fn asked() -> impl Strategy<Value = Option<i64>> {
    prop::option::weighted(0.8, count())
}

fn row(method: &str, charge: Option<u128>) -> RawPayment<'_> {
    RawPayment {
        method,
        amount_cents: 500,
        installments: None,
        charge: charge.map(Uuid::from_u128),
        card_installments: None,
    }
}

proptest! {
    #[test]
    fn a_charge_is_a_card_of_at_least_one_real_per_installment(
        method in method(), cents in charge_cents(), count in count(),
    ) {
        let allowed = match method {
            "debit_card" => count == 1,
            "credit_card" => (1..=12).contains(&count),
            _ => false,
        } && i128::from(cents) >= i128::from(count) * 100;
        let terms = ChargeTerms::parse(method, cents, count);
        prop_assert_eq!(terms.is_ok(), allowed, "{:?}", terms);
        if let Ok(terms) = terms {
            prop_assert_eq!(terms.method().as_str(), method);
            prop_assert_eq!((terms.amount().cents(), i64::from(terms.installments())), (cents, count));
        }
    }

    /// Reads back, has the shape the phone test proved, and keeps all 95
    /// random bits: two draws give one ref only when they agree on them.
    #[test]
    fn a_fresh_order_ref_reads_back_and_keeps_its_entropy(
        a in any::<[u8; ORDER_REF_ENTROPY_BYTES]>(), at in 0..ORDER_REF_ENTROPY_BYTES, flip in 1u8..32,
    ) {
        let fresh = OrderRef::from_entropy(a);
        prop_assert_eq!(fresh.as_str().len(), 22);
        prop_assert!(fresh.as_str().bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-')));
        prop_assert_eq!(&OrderRef::parse(fresh.as_str()).unwrap(), &fresh);
        let mut other = a;
        other[at] ^= flip;
        prop_assert_ne!(OrderRef::from_entropy(other), fresh);
    }

    #[test]
    fn a_ref_off_by_one_character_is_refused(
        bytes in any::<[u8; ORDER_REF_ENTROPY_BYTES]>(), at in 0usize..22, bad in "[A-Z01lo _.é]",
    ) {
        let fresh = OrderRef::from_entropy(bytes).as_str().to_owned();
        let changed = format!("{}{bad}{}", &fresh[..at], &fresh[at + 1..]);
        prop_assert!(OrderRef::parse(&changed).is_err(), "{changed}");
        prop_assert!(OrderRef::parse(&fresh[..at]).is_err(), "shorter");
        prop_assert!(OrderRef::parse(&format!("{fresh}2")).is_err(), "longer");
    }

    #[test]
    fn return_codes_take_only_their_shapes(
        aut in "[A-Za-z0-9 _;é-]{0,22}", brand in prop::option::of("[A-Za-z0-9 _;é-]{0,32}"),
    ) {
        let aut_ok = (1..=20).contains(&aut.chars().count())
            && aut.chars().all(|c| c.is_ascii_alphanumeric());
        let brand_ok = brand.as_deref().is_none_or(|brand| {
            (1..=30).contains(&brand.chars().count())
                && brand.chars().all(|c| c.is_ascii_alphanumeric() || " _-".contains(c))
        });
        let codes = ReturnCodes::parse(&aut, brand.as_deref());
        prop_assert_eq!(codes.is_ok(), aut_ok && brand_ok);
        if let Ok(codes) = codes {
            prop_assert_eq!((codes.aut(), codes.card_brand()), (aut.as_str(), brand.as_deref()));
        }
    }

    /// Required, 1..=12, on a credit card payment without a charge; refused
    /// on every other payment and on refunds.
    #[test]
    fn only_credit_without_a_charge_says_its_installments(
        method in method(), charge in prop::option::of(1u128..9), asked in asked(),
    ) {
        let paid = RawPayment { card_installments: asked, ..row(method, charge) };
        let allowed = match (method, charge) {
            ("credit_card", None) => asked.is_some_and(|n| (1..=12).contains(&n)),
            ("credit_card" | "debit_card", _) | ("pix" | "cash", None) => asked.is_none(),
            _ => false,
        };
        let parsed = parse_payments(&[paid]);
        prop_assert_eq!(parsed.is_ok(), allowed, "{:?}", parsed);
        if let Ok(rows) = parsed {
            prop_assert_eq!(rows[0].card_installments.map(|n| i64::from(n.count())), asked);
        }
        let received = parse_received(method, 500, asked);
        let allowed = match method {
            "credit_card" => asked.is_some_and(|n| (1..=12).contains(&n)),
            "debit_card" | "pix" | "cash" => asked.is_none(),
            _ => false,
        };
        prop_assert_eq!(received.is_ok(), allowed, "{:?}", received);
        let known = matches!(method, "credit_card" | "debit_card" | "pix" | "cash");
        let refunds = parse_refunds(&[paid]);
        prop_assert_eq!(refunds.is_ok(), known && charge.is_none() && asked.is_none());
    }

    /// From any state, asking twice is asking once.
    #[test]
    fn a_change_repeated_is_a_no_op(
        from in prop::sample::select(ChargeStatus::ALL.to_vec()),
        to in prop::sample::select(ChargeStatus::ALL.to_vec()),
        paid in any::<bool>(),
    ) {
        if let Ok(now) = from.change(to, paid) {
            prop_assert_eq!(now, to);
            prop_assert_eq!(now.change(to, paid), Ok(to));
        }
    }
}

#[test]
fn only_card_payments_name_a_charge_and_each_charge_once() {
    assert!(parse_payments(&[row("credit_card", Some(1)), row("debit_card", Some(2))]).is_ok());
    assert!(parse_payments(&[row("debit_card", None), row("debit_card", None)]).is_ok());
    for method in ["pix", "cash"] {
        assert_eq!(
            parse_payments(&[row("pix", None), row(method, Some(1))])
                .unwrap_err()
                .to_string(),
            "payments[1].charge_id only goes with a debit_card or credit_card payment"
        );
    }
    let twice = [row("credit_card", Some(1)), row("credit_card", Some(1))];
    assert_eq!(
        parse_payments(&twice).unwrap_err().to_string(),
        format!(
            "payments[1].charge_id {} is already on another row",
            Uuid::from_u128(1)
        )
    );
    assert!(parse_refunds(&[row("credit_card", Some(1))]).is_err());
    assert!(parse_refunds(&[row("credit_card", None)]).is_ok());
}

/// They reach a public route and must not reach a log through it.
#[test]
fn refs_and_codes_never_print() {
    let order_ref = OrderRef::from_entropy([7; ORDER_REF_ENTROPY_BYTES]);
    let codes = ReturnCodes::parse("QDSLRR", Some("visa")).unwrap();
    let printed = format!("{order_ref:?} {codes:?}");
    for secret in [order_ref.as_str(), "QDSLRR", "visa"] {
        assert!(!printed.contains(secret), "{printed}");
    }
    let malformed = "ss-not-a-ref-at-all";
    let said = OrderRef::parse(malformed).unwrap_err().to_string();
    assert!(!said.contains(malformed), "{said}");
}
