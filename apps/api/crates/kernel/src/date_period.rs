//! The days a report adds up: `from` to `to`, both included, at most
//! [`MAX_PERIOD_DAYS`]. Shared by the sales and the stock reports.

use time::{Date, Duration};

use crate::calendar_date;

/// A year, leap day included: no report reads more at once.
pub const MAX_PERIOD_DAYS: i64 = 366;

/// ```
/// use kernel::DatePeriod;
/// let december = DatePeriod::parse("2026-12-01", "2026-12-31").unwrap();
/// assert_eq!(december.days(), 31);
/// assert!(DatePeriod::parse("2026-12-31", "2026-12-01").is_err());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DatePeriod {
    from: Date,
    to: Date,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DatePeriodError {
    #[error("{field} {value:?} is not a date in YYYY-MM-DD form")]
    NotADate { field: &'static str, value: String },
    #[error("the period starts on {from} and ends on {to}: from must not be after to")]
    Backwards { from: String, to: String },
    #[error("the period {from} to {to} has {days} days; at most {MAX_PERIOD_DAYS}")]
    TooLong { from: String, to: String, days: i64 },
}

impl DatePeriod {
    /// Two `YYYY-MM-DD` dates, as the query string sends them.
    pub fn parse(from: &str, to: &str) -> Result<Self, DatePeriodError> {
        let period = Self {
            from: parse_date("from", from)?,
            to: parse_date("to", to)?,
        };
        let (from, to) = (
            calendar_date::format(period.from),
            calendar_date::format(period.to),
        );
        if period.from > period.to {
            return Err(DatePeriodError::Backwards { from, to });
        }
        let days = period.days();
        if days > MAX_PERIOD_DAYS {
            return Err(DatePeriodError::TooLong { from, to, days });
        }
        Ok(period)
    }

    /// From the first of `day`'s month to `day`.
    ///
    /// ```
    /// use kernel::{DatePeriod, calendar_date};
    /// let day = calendar_date::parse("2026-12-25").unwrap();
    /// assert_eq!(DatePeriod::month_until(day), DatePeriod::parse("2026-12-01", "2026-12-25").unwrap());
    /// ```
    pub fn month_until(day: Date) -> Self {
        Self {
            from: day.replace_day(1).unwrap_or(day),
            to: day,
        }
    }

    /// The `days` days that end with `day`, itself included.
    ///
    /// ```
    /// use kernel::{DatePeriod, calendar_date};
    /// let day = calendar_date::parse("2026-12-25").unwrap();
    /// assert_eq!(DatePeriod::ending_on(day, 25), DatePeriod::month_until(day));
    /// ```
    pub fn ending_on(day: Date, days: u16) -> Self {
        let back = Duration::days(i64::from(days.max(1)) - 1);
        Self {
            from: day.saturating_sub(back),
            to: day,
        }
    }

    /// The `days` days that start with `day`, itself included.
    ///
    /// ```
    /// use kernel::{DatePeriod, calendar_date};
    /// let day = calendar_date::parse("2026-12-25").unwrap();
    /// assert_eq!(DatePeriod::starting_on(day, 7), DatePeriod::parse("2026-12-25", "2026-12-31").unwrap());
    /// ```
    pub fn starting_on(day: Date, days: u16) -> Self {
        let ahead = Duration::days(i64::from(days.max(1)) - 1);
        Self {
            from: day,
            to: day.saturating_add(ahead),
        }
    }

    pub const fn from(self) -> Date {
        self.from
    }

    pub const fn to(self) -> Date {
        self.to
    }

    /// How many days it has, both ends included.
    pub fn days(self) -> i64 {
        (self.to - self.from).whole_days() + 1
    }
}

fn parse_date(field: &'static str, raw: &str) -> Result<Date, DatePeriodError> {
    calendar_date::parse(raw).ok_or_else(|| DatePeriodError::NotADate {
        field,
        value: raw.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_period_has_1_to_366_days() {
        assert_eq!(
            DatePeriod::parse("2026-12-25", "2026-12-25").map(DatePeriod::days),
            Ok(1)
        );
        // 2028 is a leap year: the whole of it is allowed, one day more isn't.
        assert_eq!(
            DatePeriod::parse("2028-01-01", "2028-12-31").map(DatePeriod::days),
            Ok(366)
        );
        let error = DatePeriod::parse("2028-01-01", "2029-01-01").unwrap_err();
        assert_eq!(
            error.to_string(),
            "the period 2028-01-01 to 2029-01-01 has 367 days; at most 366"
        );
    }

    #[test]
    fn a_bad_period_names_what_is_wrong() {
        let says = |from, to| DatePeriod::parse(from, to).unwrap_err().to_string();
        assert_eq!(
            says("2026-12-25", "2026-12-24"),
            "the period starts on 2026-12-25 and ends on 2026-12-24: from must not be after to"
        );
        assert_eq!(
            says("25/12/2026", "2026-12-24"),
            "from \"25/12/2026\" is not a date in YYYY-MM-DD form"
        );
        assert_eq!(
            says("2026-12-25", "2026-02-30"),
            "to \"2026-02-30\" is not a date in YYYY-MM-DD form"
        );
    }
}
