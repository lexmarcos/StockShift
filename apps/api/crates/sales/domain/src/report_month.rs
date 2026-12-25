//! The month report's two periods: the month asked for, and what it is
//! compared with. The current month runs until today and is compared with
//! as many days of the month before (all of it when it is shorter); a
//! finished month is compared with the whole month before.

use kernel::{DatePeriod, calendar_date};
use time::Date;

use crate::SalesRuleError;

/// Long before any sale: a bound for typos, not a rule.
const EARLIEST_MONTH: &str = "2000-01";

/// ```
/// use kernel::{DatePeriod, calendar_date};
/// use sales_domain::ReportMonth;
/// let today = calendar_date::parse("2026-12-25").unwrap();
/// let december = ReportMonth::parse(None, today).unwrap();
/// assert_eq!(december.period(), DatePeriod::parse("2026-12-01", "2026-12-25").unwrap());
/// assert_eq!(december.compared_with(), DatePeriod::parse("2026-11-01", "2026-11-25").unwrap());
/// let november = ReportMonth::parse(Some("2026-11"), today).unwrap();
/// assert_eq!(november.compared_with(), DatePeriod::parse("2026-10-01", "2026-10-31").unwrap());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReportMonth {
    /// Its last day, or today in the current month.
    until: Date,
    finished: bool,
}

impl ReportMonth {
    /// `YYYY-MM`, from 2000 to the month of `today`; absent = that month.
    pub fn parse(raw: Option<&str>, today: Date) -> Result<Self, SalesRuleError> {
        let current = Self {
            until: today,
            finished: false,
        };
        let Some(raw) = raw else {
            return Ok(current);
        };
        let first = calendar_date::parse(&format!("{raw}-01"))
            .ok_or_else(|| SalesRuleError::ReportMonth(raw.to_owned()))?;
        if raw == current.name() {
            return Ok(current);
        }
        if first > today || raw < EARLIEST_MONTH {
            return Err(SalesRuleError::ReportMonthOutOfRange {
                value: raw.to_owned(),
                latest: current.name(),
            });
        }
        Ok(Self {
            until: last_day(first),
            finished: true,
        })
    }

    /// `YYYY-MM`.
    pub fn name(self) -> String {
        let (year, month) = (self.until.year(), u8::from(self.until.month()));
        format!("{year:04}-{month:02}")
    }

    /// Whether the month is over: no day of it is still to come, nor today.
    pub const fn finished(self) -> bool {
        self.finished
    }

    pub fn period(self) -> DatePeriod {
        DatePeriod::month_until(self.until)
    }

    /// The month before: whole for a finished month, else as many days.
    pub fn compared_with(self) -> DatePeriod {
        let last = self.period().from().saturating_sub(time::Duration::DAY);
        let day = if self.finished {
            last.day()
        } else {
            self.until.day().min(last.day())
        };
        DatePeriod::month_until(last.replace_day(day).unwrap_or(last))
    }
}

fn last_day(date: Date) -> Date {
    date.replace_day(date.month().length(date.year()))
        .unwrap_or(date)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(raw: &str) -> Date {
        calendar_date::parse(raw).unwrap()
    }

    fn periods(raw: Option<&str>, today: &str) -> [String; 4] {
        let month = ReportMonth::parse(raw, day(today)).unwrap();
        let (now, before) = (month.period(), month.compared_with());
        [now.from(), now.to(), before.from(), before.to()].map(calendar_date::format)
    }

    #[test]
    fn the_current_month_is_compared_with_as_many_days() {
        assert_eq!(
            periods(None, "2027-01-01"),
            ["2027-01-01", "2027-01-01", "2026-12-01", "2026-12-01"]
        );
        // March 30 against a February of 28 days: all of it.
        assert_eq!(
            periods(Some("2027-03"), "2027-03-30"),
            ["2027-03-01", "2027-03-30", "2027-02-01", "2027-02-28"]
        );
        // The month's last day is still today, not a finished month.
        assert_eq!(
            periods(None, "2026-11-30"),
            ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-30"]
        );
    }

    #[test]
    fn a_finished_month_is_compared_with_the_whole_month_before() {
        assert_eq!(
            periods(Some("2028-02"), "2028-03-01"),
            ["2028-02-01", "2028-02-29", "2028-01-01", "2028-01-31"]
        );
        assert_eq!(
            periods(Some("2027-01"), "2027-03-30"),
            ["2027-01-01", "2027-01-31", "2026-12-01", "2026-12-31"]
        );
    }

    #[test]
    fn a_month_is_yyyy_mm_and_has_started() {
        let says = |raw| {
            ReportMonth::parse(Some(raw), day("2026-12-25"))
                .unwrap_err()
                .to_string()
        };
        assert_eq!(
            says("2027-01"),
            "month is 2027-01; it must be between 2000-01 and 2026-12 (this month)"
        );
        assert_eq!(
            says("1999-12"),
            "month is 1999-12; it must be between 2000-01 and 2026-12 (this month)"
        );
        for raw in ["2026-13", "2026-1", "12/2026", "2026-12-01", ""] {
            assert_eq!(
                says(raw),
                format!("month {raw:?} is not a month in YYYY-MM form")
            );
        }
        assert!(ReportMonth::parse(Some("2000-01"), day("2026-12-25")).is_ok());
    }
}
