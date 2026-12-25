//! Fiado: the part of a sale paid later, in 1..12 monthly installments.
//! Mirrors migration 0024 (`sales_installment_due_on`,
//! `sales_installment_amount`, the fiado trigger's date bounds): the
//! database writes the installments, this computes the same plan so the API
//! can refuse bad terms with a 422 first and tests can compare both.
//!
//! - Due dates: the first one is chosen; installment k (1-based) falls
//!   k - 1 months after it, on the same day, or on the month's last day
//!   when that month is shorter (Jan 31 → Feb 28/29 → Mar 31: always
//!   counted from the first date, never from the previous one, so a short
//!   month doesn't pull the later ones earlier). PostgreSQL's
//!   `date + interval 'n months'` does the same.
//! - Amounts: equal, the leftover cents on the last one (100 in 3 = 33,
//!   33, 34). Each must be at least 1 cent, so the fiado amount must be at
//!   least the count.
//! - The first due date is between the sale's date and one year after it
//!   (same day 12 months later, clamped). A sale typed in late counts from
//!   the day it was made ([`crate::BusinessDate`]).

use kernel::Money;
use time::{Date, Month};

use crate::SalesRuleError;

/// At most this many installments.
pub const MAX_INSTALLMENTS: u8 = 12;
/// The first installment is due at most this many months after the sale.
pub const MAX_FIRST_DUE_MONTHS: u8 = 12;

/// The terms as the client sent them.
#[derive(Debug, Clone, Copy)]
pub struct RawTerms<'a> {
    pub count: i64,
    /// `YYYY-MM-DD`.
    pub first_due_on: &'a str,
}

/// How a fiado amount is split: 1..12 installments from a first due date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InstallmentTerms {
    count: u8,
    first_due_on: Date,
}

impl InstallmentTerms {
    /// `index` is the payment row the terms belong to (for the message).
    ///
    /// ```
    /// use sales_domain::{InstallmentTerms, RawTerms};
    /// let terms = InstallmentTerms::parse(0, RawTerms { count: 3, first_due_on: "2027-01-31" });
    /// assert_eq!(terms.unwrap().count(), 3);
    /// assert!(InstallmentTerms::parse(0, RawTerms { count: 13, first_due_on: "2027-01-31" }).is_err());
    /// ```
    pub fn parse(index: usize, raw: RawTerms<'_>) -> Result<Self, SalesRuleError> {
        let count = u8::try_from(raw.count)
            .ok()
            .filter(|count| (1..=MAX_INSTALLMENTS).contains(count))
            .ok_or(SalesRuleError::InstallmentCount {
                index,
                value: raw.count,
            })?;
        let first_due_on = kernel::calendar_date::parse(raw.first_due_on).ok_or_else(|| {
            SalesRuleError::DueDate {
                index,
                value: raw.first_due_on.to_owned(),
            }
        })?;
        Ok(Self {
            count,
            first_due_on,
        })
    }

    pub const fn count(self) -> u8 {
        self.count
    }

    pub const fn first_due_on(self) -> Date {
        self.first_due_on
    }

    /// The first due date must fall between `sold_on` (the sale's date) and
    /// 12 months later.
    ///
    /// ```
    /// use sales_domain::{InstallmentTerms, RawTerms};
    /// use time::{Date, Month};
    /// let sold_on = Date::from_calendar_date(2026, Month::December, 10).unwrap();
    /// let terms = |day| InstallmentTerms::parse(0, RawTerms { count: 1, first_due_on: day }).unwrap();
    /// assert!(terms("2026-12-10").check_first_due(sold_on).is_ok());
    /// assert!(terms("2027-12-10").check_first_due(sold_on).is_ok());
    /// assert!(terms("2026-12-09").check_first_due(sold_on).is_err());
    /// assert!(terms("2027-12-11").check_first_due(sold_on).is_err());
    /// ```
    pub fn check_first_due(self, sold_on: Date) -> Result<(), SalesRuleError> {
        let latest = months_after(sold_on, MAX_FIRST_DUE_MONTHS);
        if (sold_on..=latest).contains(&self.first_due_on) {
            return Ok(());
        }
        Err(SalesRuleError::FirstDueOutOfRange {
            first: kernel::calendar_date::format(self.first_due_on),
            sold_on: kernel::calendar_date::format(sold_on),
            latest: kernel::calendar_date::format(latest),
        })
    }
}

/// One installment of a plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Installment {
    /// 1-based.
    pub number: u8,
    pub due_on: Date,
    pub amount: Money,
}

/// `months` months after `first`, on the same day or the month's last day.
///
/// ```
/// use sales_domain::months_after;
/// use time::{Date, Month};
/// let jan31 = Date::from_calendar_date(2027, Month::January, 31).unwrap();
/// assert_eq!(months_after(jan31, 1), Date::from_calendar_date(2027, Month::February, 28).unwrap());
/// assert_eq!(months_after(jan31, 2), Date::from_calendar_date(2027, Month::March, 31).unwrap());
/// ```
pub fn months_after(first: Date, months: u8) -> Date {
    let index = i64::from(first.year()) * 12 + i64::from(u8::from(first.month())) - 1;
    let target = index + i64::from(months);
    let year = i32::try_from(target.div_euclid(12)).unwrap_or(first.year());
    let month = u8::try_from(target.rem_euclid(12) + 1)
        .ok()
        .and_then(|month| Month::try_from(month).ok())
        .unwrap_or(first.month());
    let day = first.day().min(month.length(year));
    Date::from_calendar_date(year, month, day).unwrap_or(first)
}

/// The installments of `amount` on `terms`: due dates by [`months_after`],
/// equal amounts, the leftover cents on the last one.
///
/// ```
/// use kernel::Money;
/// use sales_domain::{InstallmentTerms, RawTerms, plan};
/// let terms = InstallmentTerms::parse(0, RawTerms { count: 3, first_due_on: "2027-01-31" }).unwrap();
/// let plan = plan(Money::from_cents(10_000).unwrap(), terms).unwrap();
/// let cents: Vec<i64> = plan.iter().map(|i| i.amount.cents()).collect();
/// assert_eq!(cents, [3_333, 3_333, 3_334]);
/// ```
pub fn plan(amount: Money, terms: InstallmentTerms) -> Result<Vec<Installment>, SalesRuleError> {
    let count = i64::from(terms.count);
    if amount.cents() < count {
        return Err(SalesRuleError::FiadoTooSmall {
            amount: amount.cents(),
            count: terms.count,
        });
    }
    let share = amount.cents() / count;
    let leftover = amount.cents() % count;
    (1..=terms.count)
        .map(|number| {
            let extra = if number == terms.count { leftover } else { 0 };
            let cents = Money::from_cents(share + extra)
                .map_err(|error| SalesRuleError::Overflow(error.to_string()))?;
            Ok(Installment {
                number,
                due_on: months_after(terms.first_due_on, number - 1),
                amount: cents,
            })
        })
        .collect()
}

/// Days past due on `today`; 0 when not yet late (due today is not late).
///
/// ```
/// use time::{Date, Month};
/// let due = Date::from_calendar_date(2026, Month::November, 30).unwrap();
/// let today = Date::from_calendar_date(2026, Month::December, 10).unwrap();
/// assert_eq!(sales_domain::days_late(due, today), 10);
/// assert_eq!(sales_domain::days_late(today, today), 0);
/// ```
pub fn days_late(due_on: Date, today: Date) -> i64 {
    (today - due_on).whole_days().max(0)
}
