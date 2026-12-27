//! An old debt: what a customer already owed on a paper card before the
//! app, with the card's history. Mirrors migration 0036 (its CHECKs and the
//! deferred "adds up"), so the API refuses a bad card with a 422 first.
//!
//! The client sends the balance and the lines: a mismatch is refused naming
//! both numbers, never silently recomputed, because one of them was misread.
//!
//! Two steps, like [`crate::BusinessDate`]: [`OldDebt::parse`] judges the
//! card itself; [`OldDebt::recorded_on`] judges it against the day it is
//! recorded, once the request is known to be new, so a repeat replays.

use catalog_domain::{CatalogRuleError, FreeText, MAX_LINE_NOTE_CHARS};
use kernel::{Money, calendar_date};
use time::{Date, Month};

use crate::{SalesRuleError, months_after, parse_note};

/// At most this many lines on one card.
pub const MAX_OLD_DEBT_LINES: usize = 300;
/// The agreed deadline is at most this many years after the record day.
pub const MAX_DUE_YEARS: u8 = 5;

const MONTHS_IN_A_YEAR: u8 = 12;

/// No date on a card is earlier than this.
const EARLIEST: Date = match Date::from_calendar_date(2000, Month::January, 1) {
    Ok(date) => date,
    Err(_) => Date::MIN,
};

/// Every way a card is refused. Messages name the field and the value.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum OldDebtError {
    #[error("opening_cents must be >= 0, got {0}")]
    Opening(i64),
    #[error("amount_cents must be > 0, got {0}")]
    Amount(i64),
    #[error("lines must have at most {MAX_OLD_DEBT_LINES} entries, got {0}")]
    TooManyLines(usize),
    #[error("lines[{index}].kind {value:?} is unknown, expected purchase or payment")]
    LineKind { index: usize, value: String },
    #[error("lines[{index}].amount_cents must be > 0, got {value}")]
    LineAmount { index: usize, value: i64 },
    #[error("lines[{index}].{source}")]
    LineText {
        index: usize,
        source: CatalogRuleError,
    },
    #[error("{field} {value:?} is not a date in YYYY-MM-DD form")]
    NotADate { field: String, value: String },
    #[error("{field} is {value}; it must be between {earliest} and {latest} ({why})")]
    DateOutOfRange {
        field: String,
        value: String,
        earliest: String,
        latest: String,
        why: &'static str,
    },
    #[error(
        "the balance is {amount} cents but the card adds up to {sum} cents ({opening} before the \
         first line + {purchases} bought - {payments} paid)"
    )]
    DoesNotAddUp {
        amount: i64,
        sum: i128,
        opening: i64,
        purchases: i128,
        payments: i128,
    },
}

/// What a line of the card says happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OldDebtLineKind {
    /// She bought: the debt grew.
    Purchase,
    /// She paid: the debt shrank.
    Payment,
}

impl OldDebtLineKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Purchase => "purchase",
            Self::Payment => "payment",
        }
    }

    /// ```
    /// use sales_domain::OldDebtLineKind;
    /// assert_eq!(OldDebtLineKind::parse("payment"), Some(OldDebtLineKind::Payment));
    /// assert_eq!(OldDebtLineKind::parse("Payment"), None);
    /// ```
    pub fn parse(raw: &str) -> Option<Self> {
        [Self::Purchase, Self::Payment]
            .into_iter()
            .find(|kind| kind.as_str() == raw)
    }
}

/// A line as the client sent it.
#[derive(Debug, Clone, Copy)]
pub struct RawOldDebtLine<'a> {
    pub kind: &'a str,
    pub amount_cents: i64,
    pub happened_on: Option<&'a str>,
    pub description: Option<&'a str>,
}

/// A card as the client sent it; dates are `YYYY-MM-DD`.
#[derive(Debug, Clone)]
pub struct RawOldDebt<'a> {
    pub opening_cents: i64,
    pub amount_cents: i64,
    pub as_of: &'a str,
    pub due_on: Option<&'a str>,
    pub note: Option<&'a str>,
    pub lines: Vec<RawOldDebtLine<'a>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OldDebtLine {
    pub kind: OldDebtLineKind,
    pub amount: Money,
    pub happened_on: Option<Date>,
    pub description: Option<FreeText>,
}

/// A card that adds up.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OldDebt {
    opening: Money,
    amount: Money,
    as_of: Date,
    due_on: Option<Date>,
    note: Option<FreeText>,
    lines: Vec<OldDebtLine>,
}

impl OldDebt {
    /// ```
    /// use sales_domain::{OldDebt, RawOldDebt, RawOldDebtLine};
    /// let line = |kind, amount_cents| RawOldDebtLine {
    ///     kind, amount_cents, happened_on: None, description: None,
    /// };
    /// let card = |amount_cents| RawOldDebt {
    ///     opening_cents: 1_000, amount_cents, as_of: "2026-12-20", due_on: None, note: None,
    ///     lines: vec![line("purchase", 5_000), line("payment", 2_000)],
    /// };
    /// assert_eq!(OldDebt::parse(&card(4_000)).unwrap().amount().cents(), 4_000);
    /// assert_eq!(
    ///     OldDebt::parse(&card(4_500)).unwrap_err().to_string(),
    ///     "the balance is 4500 cents but the card adds up to 4000 cents (1000 before the first \
    ///      line + 5000 bought - 2000 paid)"
    /// );
    /// ```
    pub fn parse(raw: &RawOldDebt<'_>) -> Result<Self, SalesRuleError> {
        let opening = Money::from_cents(raw.opening_cents)
            .map_err(|_| OldDebtError::Opening(raw.opening_cents))?;
        let amount = positive(raw.amount_cents).ok_or(OldDebtError::Amount(raw.amount_cents))?;
        let as_of = date("as_of", raw.as_of)?;
        let due_on = raw.due_on.map(|due| date("due_on", due)).transpose()?;
        let note = parse_note("note", raw.note)?;
        let lines = parse_lines(&raw.lines, as_of)?;
        check_adds_up(opening, amount, &lines)?;
        Ok(Self {
            opening,
            amount,
            as_of,
            due_on,
            note,
            lines,
        })
    }

    /// Whether it can be recorded on `today`: the balance's day is from 2000 to
    /// today, and the deadline is from 2000 to [`MAX_DUE_YEARS`] years
    /// ahead (a card may be past due already).
    ///
    /// ```
    /// use sales_domain::{OldDebt, RawOldDebt};
    /// use time::{Date, Month};
    /// let today = Date::from_calendar_date(2026, Month::December, 27).unwrap();
    /// let card = |as_of, due_on| OldDebt::parse(&RawOldDebt {
    ///     opening_cents: 100, amount_cents: 100, as_of, due_on, note: None, lines: vec![],
    /// }).unwrap();
    /// assert!(card("2026-12-27", Some("2020-01-31")).recorded_on(today).is_ok());
    /// assert!(card("2026-12-28", None).recorded_on(today).is_err());
    /// assert!(card("2026-12-27", Some("2031-12-28")).recorded_on(today).is_err());
    /// ```
    pub fn recorded_on(&self, today: Date) -> Result<(), SalesRuleError> {
        within("as_of", self.as_of, (today, "today"))?;
        if let Some(due_on) = self.due_on {
            let latest = months_after(today, MAX_DUE_YEARS * MONTHS_IN_A_YEAR);
            within("due_on", due_on, (latest, "5 years from today"))?;
        }
        Ok(())
    }

    /// Owed before the card's first line.
    pub const fn opening(&self) -> Money {
        self.opening
    }

    /// The balance on [`Self::as_of`].
    pub const fn amount(&self) -> Money {
        self.amount
    }

    pub const fn as_of(&self) -> Date {
        self.as_of
    }

    /// The agreed deadline; `None` = none, never late.
    pub const fn due_on(&self) -> Option<Date> {
        self.due_on
    }

    pub fn note(&self) -> Option<&str> {
        self.note.as_ref().map(FreeText::as_str)
    }

    pub fn lines(&self) -> &[OldDebtLine] {
        &self.lines
    }
}

fn positive(cents: i64) -> Option<Money> {
    Money::from_cents(cents).ok().filter(|m| *m > Money::ZERO)
}

fn date(field: impl Into<String>, raw: &str) -> Result<Date, OldDebtError> {
    calendar_date::parse(raw).ok_or_else(|| OldDebtError::NotADate {
        field: field.into(),
        value: raw.to_owned(),
    })
}

/// `latest` comes with what it is, for the message.
fn within(
    field: impl Into<String>,
    value: Date,
    (latest, why): (Date, &'static str),
) -> Result<(), OldDebtError> {
    if (EARLIEST..=latest).contains(&value) {
        return Ok(());
    }
    Err(OldDebtError::DateOutOfRange {
        field: field.into(),
        value: calendar_date::format(value),
        earliest: calendar_date::format(EARLIEST),
        latest: calendar_date::format(latest),
        why,
    })
}

fn parse_lines(raw: &[RawOldDebtLine<'_>], as_of: Date) -> Result<Vec<OldDebtLine>, OldDebtError> {
    if raw.len() > MAX_OLD_DEBT_LINES {
        return Err(OldDebtError::TooManyLines(raw.len()));
    }
    raw.iter()
        .enumerate()
        .map(|(index, line)| parse_line(index, line, as_of))
        .collect()
}

fn parse_line(
    index: usize,
    raw: &RawOldDebtLine<'_>,
    as_of: Date,
) -> Result<OldDebtLine, OldDebtError> {
    let kind = OldDebtLineKind::parse(raw.kind).ok_or_else(|| OldDebtError::LineKind {
        index,
        value: raw.kind.to_owned(),
    })?;
    let amount = positive(raw.amount_cents).ok_or(OldDebtError::LineAmount {
        index,
        value: raw.amount_cents,
    })?;
    let happened_on = raw
        .happened_on
        .map(|on| line_date(index, on, as_of))
        .transpose()?;
    let description =
        FreeText::parse_optional("description", raw.description, MAX_LINE_NOTE_CHARS, false)
            .map_err(|source| OldDebtError::LineText { index, source })?;
    Ok(OldDebtLine {
        kind,
        amount,
        happened_on,
        description,
    })
}

fn line_date(index: usize, raw: &str, as_of: Date) -> Result<Date, OldDebtError> {
    let field = format!("lines[{index}].happened_on");
    let on = date(field.clone(), raw)?;
    within(field, on, (as_of, "as_of"))?;
    Ok(on)
}

/// opening + purchases - payments = amount. Wide sums: 300 lines of cents
/// can't overflow them.
fn check_adds_up(opening: Money, amount: Money, lines: &[OldDebtLine]) -> Result<(), OldDebtError> {
    let total = |kind| -> i128 {
        lines
            .iter()
            .filter(|line| line.kind == kind)
            .map(|line| i128::from(line.amount.cents()))
            .sum()
    };
    let purchases = total(OldDebtLineKind::Purchase);
    let payments = total(OldDebtLineKind::Payment);
    let sum = i128::from(opening.cents()) + purchases - payments;
    if sum == i128::from(amount.cents()) {
        return Ok(());
    }
    Err(OldDebtError::DoesNotAddUp {
        amount: amount.cents(),
        sum,
        opening: opening.cents(),
        purchases,
        payments,
    })
}
