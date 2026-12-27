//! Property tests for old debts: a card is taken exactly when its opening,
//! purchases and payments add up to the balance, whatever the order of its
//! lines; dates keep to their ranges; every refusal names the field and the
//! value; and old debts are settled before any installment.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test generators: a bad setup must fail the test"
)]

use kernel::calendar_date;
use proptest::prelude::*;
use sales_domain::{
    DueOrder, MAX_OLD_DEBT_LINES, OldDebt, RawOldDebt, RawOldDebtLine, SettlingOrder, months_after,
};
use time::{Date, Duration, Month, OffsetDateTime};

const TODAY: &str = "2026-12-27";

fn line(kind: &str, amount_cents: i64) -> RawOldDebtLine<'_> {
    RawOldDebtLine {
        kind,
        amount_cents,
        happened_on: None,
        description: None,
    }
}

fn card<'a>(
    opening_cents: i64,
    amount_cents: i64,
    lines: Vec<RawOldDebtLine<'a>>,
) -> RawOldDebt<'a> {
    RawOldDebt {
        opening_cents,
        amount_cents,
        as_of: TODAY,
        due_on: None,
        note: None,
        lines,
    }
}

fn refusal(raw: &RawOldDebt<'_>) -> String {
    OldDebt::parse(raw).unwrap_err().to_string()
}

fn cents() -> impl Strategy<Value = i64> {
    prop_oneof![
        prop::sample::select(vec![1, 2, 99, 100, i64::MAX - 1, i64::MAX]),
        1i64..=1_000_000,
    ]
}

/// Any day from 1999 to 2033, the range's edges included.
fn day() -> impl Strategy<Value = Date> {
    let start = Date::from_calendar_date(1999, Month::December, 25).unwrap();
    prop_oneof![
        0i64..14,
        9_860i64..9_875,   // around TODAY
        11_685i64..11_700, // around 5 years later
        0i64..12_500,
    ]
    .prop_map(move |n| start + Duration::days(n))
}

proptest! {
    #[test]
    fn a_card_is_taken_exactly_when_it_adds_up(
        opening in prop_oneof![Just(0i64), cents()],
        lines in prop::collection::vec((any::<bool>(), cents()), 0..20),
        off_by in prop_oneof![Just(0i64), -2i64..=2],
    ) {
        let sum = lines.iter().fold(i128::from(opening), |sum, (bought, cents)| {
            if *bought { sum + i128::from(*cents) } else { sum - i128::from(*cents) }
        });
        let Ok(amount) = i64::try_from(sum + i128::from(off_by)) else {
            return Ok(());
        };
        let raw: Vec<_> = lines
            .iter()
            .map(|(bought, cents)| line(if *bought { "purchase" } else { "payment" }, *cents))
            .collect();
        let parsed = OldDebt::parse(&card(opening, amount, raw));
        prop_assert_eq!(parsed.is_ok(), amount > 0 && off_by == 0);
        match parsed {
            Ok(debt) => {
                prop_assert_eq!(debt.amount().cents(), amount);
                prop_assert_eq!(debt.lines().len(), lines.len());
            }
            Err(refused) if amount > 0 => {
                let says = refused.to_string();
                prop_assert!(says.contains(&format!("{amount} cents")), "{}", says);
                prop_assert!(says.contains(&format!("{sum} cents")), "{}", says);
            }
            Err(refused) => prop_assert_eq!(
                refused.to_string(),
                format!("amount_cents must be > 0, got {amount}")
            ),
        }
    }

    #[test]
    fn dates_keep_to_their_ranges(as_of in day(), due in day(), on in day()) {
        let first = Date::from_calendar_date(2000, Month::January, 1).unwrap();
        let today = calendar_date::parse(TODAY).unwrap();
        let (as_of_raw, due_raw, on_raw) = (
            calendar_date::format(as_of),
            calendar_date::format(due),
            calendar_date::format(on),
        );
        let mut bought = line("purchase", 100);
        bought.happened_on = Some(&on_raw);
        let mut raw = card(0, 100, vec![bought]);
        raw.as_of = &as_of_raw;
        raw.due_on = Some(&due_raw);
        let taken = OldDebt::parse(&raw).and_then(|debt| debt.recorded_on(today));
        let fits = first <= on && on <= as_of && as_of <= today
            && first <= due && due <= months_after(today, 60);
        prop_assert_eq!(taken.is_ok(), fits, "{:?}", taken);
    }

    /// Old debts by (as_of, id), then installments, whatever their dates.
    #[test]
    fn old_debts_come_before_every_installment(
        debts in prop::collection::vec((day(), any::<u128>()), 0..6),
        due in prop::collection::vec((day(), any::<u128>(), 1u8..=12), 0..6),
    ) {
        let mut order: Vec<SettlingOrder> = due
            .iter()
            .map(|&(due_on, sale, number)| SettlingOrder::Installment(DueOrder {
                due_on, sold_at: OffsetDateTime::UNIX_EPOCH, sale, number,
            }))
            .chain(debts.iter().map(|&(as_of, debt)| SettlingOrder::OldDebt { as_of, debt }))
            .collect();
        order.sort();
        let mut sorted = debts.clone();
        sorted.sort();
        let first: Vec<(Date, u128)> = order
            .iter()
            .take(debts.len())
            .filter_map(|next| match next {
                SettlingOrder::OldDebt { as_of, debt } => Some((*as_of, *debt)),
                SettlingOrder::Installment(_) => None,
            })
            .collect();
        prop_assert_eq!(first, sorted);
    }
}

#[test]
fn every_refusal_names_the_field_and_the_value() {
    let with = |bad: RawOldDebtLine<'static>| card(0, 100, vec![line("purchase", 100), bad]);
    let dated = |on| RawOldDebtLine {
        happened_on: Some(on),
        ..line("purchase", 1)
    };
    let cases = [
        (card(-1, 100, vec![]), "opening_cents must be >= 0, got -1"),
        (card(100, 0, vec![]), "amount_cents must be > 0, got 0"),
        (
            with(line("compra", 1)),
            "lines[1].kind \"compra\" is unknown, expected purchase or payment",
        ),
        (
            with(line("payment", 0)),
            "lines[1].amount_cents must be > 0, got 0",
        ),
        (
            with(dated("10/03/2026")),
            "lines[1].happened_on \"10/03/2026\" is not a date in YYYY-MM-DD form",
        ),
        (
            with(dated("2026-12-28")),
            "lines[1].happened_on is 2026-12-28; it must be between 2000-01-01 and 2026-12-27 \
             (as_of)",
        ),
        (
            with(RawOldDebtLine {
                description: Some("two\nlines"),
                ..line("purchase", 1)
            }),
            "lines[1].description \"two\\nlines\" is invalid: must be a single line without \
             control characters",
        ),
    ];
    for (raw, says) in cases {
        assert_eq!(refusal(&raw), says);
    }
    let many = vec![line("purchase", 1); MAX_OLD_DEBT_LINES + 1];
    assert_eq!(
        refusal(&card(0, 301, many)),
        "lines must have at most 300 entries, got 301"
    );
    let most = vec![line("purchase", 1); MAX_OLD_DEBT_LINES];
    assert!(OldDebt::parse(&card(0, 300, most)).is_ok());
}

#[test]
fn the_days_out_of_range_are_named_with_the_range() {
    let today = calendar_date::parse(TODAY).unwrap();
    let says = |as_of: &'static str, due_on| {
        let raw = RawOldDebt {
            as_of,
            due_on,
            ..card(100, 100, vec![])
        };
        let debt = OldDebt::parse(&raw).unwrap();
        debt.recorded_on(today).unwrap_err().to_string()
    };
    assert_eq!(
        says("2026-12-28", None),
        "as_of is 2026-12-28; it must be between 2000-01-01 and 2026-12-27 (today)"
    );
    assert_eq!(
        says(TODAY, Some("2031-12-28")),
        "due_on is 2031-12-28; it must be between 2000-01-01 and 2031-12-27 (5 years from today)"
    );
}
