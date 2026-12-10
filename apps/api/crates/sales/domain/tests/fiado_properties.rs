//! Property tests for fiado: installment plans (sum, count, leftover on the
//! last, monthly dates clamped to short months), the first due date's
//! bounds, late days, and how a payment settles open installments.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test generators: a bad setup must fail the test"
)]

use kernel::Money;
use proptest::prelude::*;
use sales_domain::{
    InstallmentTerms, MAX_INSTALLMENTS, RawTerms, SalesRuleError, allocate, days_late,
    months_after, plan,
};
use time::{Date, Duration, Month};

fn money(cents: i64) -> Money {
    Money::from_cents(cents).unwrap()
}

/// Any day from 2000 to 2199, month ends and leap days well represented.
fn day() -> impl Strategy<Value = Date> {
    let start = Date::from_calendar_date(2000, Month::January, 1).unwrap();
    prop_oneof![
        (0i64..73_000).prop_map(move |n| start + Duration::days(n)),
        (2000i32..2199, 1u8..=12).prop_map(|(year, month)| {
            let month = Month::try_from(month).unwrap();
            Date::from_calendar_date(year, month, month.length(year)).unwrap()
        }),
    ]
}

fn terms(count: u8, first: Date) -> InstallmentTerms {
    let first = kernel::calendar_date::format(first);
    InstallmentTerms::parse(
        0,
        RawTerms {
            count: i64::from(count),
            first_due_on: &first,
        },
    )
    .unwrap()
}

fn amount() -> impl Strategy<Value = i64> {
    prop_oneof![
        prop::sample::select(vec![1, 2, 11, 12, 13, 99, 100, 101]),
        1i64..=10_000_000,
    ]
}

proptest! {
    #[test]
    fn a_plan_adds_up_with_the_leftover_on_the_last(
        cents in amount(),
        count in 1u8..=MAX_INSTALLMENTS,
        first in day(),
    ) {
        let result = plan(money(cents), terms(count, first));
        if cents < i64::from(count) {
            let too_small = matches!(result, Err(SalesRuleError::FiadoTooSmall { .. }));
            prop_assert!(too_small);
            return Ok(());
        }
        let plan = result.unwrap();
        prop_assert_eq!(plan.len(), usize::from(count));
        prop_assert_eq!(plan.iter().map(|i| i.amount.cents()).sum::<i64>(), cents);
        let share = cents / i64::from(count);
        for (k, installment) in plan.iter().enumerate() {
            prop_assert_eq!(usize::from(installment.number), k + 1);
            prop_assert!(installment.amount.cents() >= 1);
            if k + 1 < plan.len() {
                prop_assert_eq!(installment.amount.cents(), share);
            }
        }
        prop_assert_eq!(plan.last().unwrap().amount.cents(), share + cents % i64::from(count));
        prop_assert_eq!(plan[0].due_on, first);
        for pair in plan.windows(2) {
            prop_assert!(pair[0].due_on < pair[1].due_on, "dates go forward");
        }
    }

    /// Same day k months later, or the month's last day when it is shorter;
    /// always counted from the first date.
    #[test]
    fn due_dates_keep_the_day_or_clamp_to_the_months_end(first in day(), months in 0u8..=24) {
        let due = months_after(first, months);
        let index = |d: Date| i32::from(u8::from(d.month())) + d.year() * 12;
        prop_assert_eq!(index(due) - index(first), i32::from(months));
        let last = due.month().length(due.year());
        prop_assert_eq!(due.day(), first.day().min(last));
    }

    #[test]
    fn the_first_due_date_is_from_today_to_a_year_later(today in day(), offset in -3i64..=400) {
        let first = today + Duration::days(offset);
        let ok = terms(1, first).check_first_due(today).is_ok();
        prop_assert_eq!(ok, first >= today && first <= months_after(today, 12));
    }

    #[test]
    fn late_days_count_from_the_day_after_the_due_date(due in day(), offset in -40i64..=40) {
        let today = due + Duration::days(offset);
        prop_assert_eq!(days_late(due, today), offset.max(0));
    }

    /// Oldest first: every installment before the last one touched is paid
    /// in full, none after it gets anything, the shares sum to the payment
    /// and none exceeds what it owed; more than owed is refused.
    #[test]
    fn a_payment_settles_the_oldest_first(
        owed in prop::collection::vec(amount(), 0..=12),
        paid in amount(),
    ) {
        let owed: Vec<Money> = owed.into_iter().map(money).collect();
        let total: i64 = owed.iter().map(|m| m.cents()).sum();
        let Ok(shares) = allocate(money(paid), &owed) else {
            prop_assert!(paid > total);
            return Ok(());
        };
        prop_assert!(paid <= total);
        prop_assert_eq!(shares.len(), owed.len());
        prop_assert_eq!(shares.iter().map(|m| m.cents()).sum::<i64>(), paid);
        let touched = shares.iter().rposition(|s| s.cents() > 0);
        for (k, (share, each)) in shares.iter().zip(&owed).enumerate() {
            prop_assert!(share <= each);
            match touched {
                Some(last) if k < last => prop_assert_eq!(share, each),
                Some(last) if k > last => prop_assert_eq!(share.cents(), 0),
                _ => {}
            }
        }
    }
}

#[test]
fn days_29_to_31_clamp_in_shorter_months() {
    let date = |y, m, d| Date::from_calendar_date(y, m, d).unwrap();
    let dates = |first, count| {
        plan(money(1_200), terms(count, first))
            .unwrap()
            .iter()
            .map(|i| kernel::calendar_date::format(i.due_on))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        dates(date(2027, Month::January, 31), 4),
        ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]
    );
    assert_eq!(
        dates(date(2027, Month::December, 30), 3),
        ["2027-12-30", "2028-01-30", "2028-02-29"],
        "leap February, across the new year"
    );
    assert_eq!(
        dates(date(2028, Month::February, 29), 2),
        ["2028-02-29", "2028-03-29"],
        "the 29th stays the 29th"
    );
}

#[test]
fn bad_terms_are_named() {
    let raw = |count, first_due_on| RawTerms {
        count,
        first_due_on,
    };
    let message = |raw| InstallmentTerms::parse(1, raw).unwrap_err().to_string();
    assert_eq!(
        message(raw(0, "2027-01-10")),
        "payments[1].installments.count must be 1..12, got 0"
    );
    assert_eq!(
        message(raw(3, "2027-02-30")),
        "payments[1].installments.first_due_on \"2027-02-30\" is not a date in YYYY-MM-DD form"
    );
    let today = Date::from_calendar_date(2026, Month::December, 10).unwrap();
    let early = InstallmentTerms::parse(0, raw(1, "2026-12-09")).unwrap();
    assert_eq!(
        early.check_first_due(today).unwrap_err().to_string(),
        "the first installment is due on 2026-12-09; it must be between 2026-12-10 (the sale's \
         date) and 2027-12-10"
    );
}
