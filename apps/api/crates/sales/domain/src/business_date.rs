//! The day a sale or a customer payment happened, when it is typed in
//! later. Mirrors migration 0033's `*_recent` CHECKs: from
//! [`MAX_DAYS_BACK`] days before the day it is recorded to that day
//! (America/Fortaleza, the API's clock), never in the future.
//!
//! Two steps, because a repeated request must replay its document even when
//! its date has since aged out of the range: [`BusinessDate::parse`] refuses
//! what is no date at all, [`BusinessDate::recorded_on`] judges the range,
//! once the document is known to be new.

use kernel::calendar_date;
use time::{Date, Duration};

use crate::SalesRuleError;

/// How late a sale or a payment may be typed in.
pub const MAX_DAYS_BACK: i64 = 60;

/// The date the client sent in `field`, if any; absent = today.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BusinessDate {
    field: &'static str,
    asked: Option<Date>,
}

impl BusinessDate {
    /// Nothing was asked: it happens as it is recorded.
    ///
    /// ```
    /// use sales_domain::BusinessDate;
    /// let day = time::Date::from_calendar_date(2026, time::Month::December, 25).unwrap();
    /// assert_eq!(BusinessDate::today().recorded_on(day), Ok(day));
    /// ```
    pub const fn today() -> Self {
        Self {
            field: "sold_on",
            asked: None,
        }
    }

    /// ```
    /// use sales_domain::BusinessDate;
    /// assert!(BusinessDate::parse("sold_on", Some("2026-12-20")).is_ok());
    /// assert!(BusinessDate::parse("sold_on", None).is_ok());
    /// assert!(BusinessDate::parse("sold_on", Some("20/12/2026")).is_err());
    /// ```
    pub fn parse(field: &'static str, raw: Option<&str>) -> Result<Self, SalesRuleError> {
        let asked = raw
            .map(|raw| {
                calendar_date::parse(raw).ok_or_else(|| SalesRuleError::BusinessDate {
                    field,
                    value: raw.to_owned(),
                })
            })
            .transpose()?;
        Ok(Self { field, asked })
    }

    /// The date it happened, for something recorded on `today`.
    ///
    /// ```
    /// use sales_domain::BusinessDate;
    /// use time::{Date, Month};
    /// let today = Date::from_calendar_date(2026, Month::December, 25).unwrap();
    /// let on = |raw| BusinessDate::parse("sold_on", raw).unwrap().recorded_on(today);
    /// assert_eq!(on(None), Ok(today));
    /// assert!(on(Some("2026-10-26")).is_ok()); // 60 days back
    /// assert!(on(Some("2026-10-25")).is_err());
    /// assert!(on(Some("2026-12-26")).is_err()); // tomorrow
    /// ```
    pub fn recorded_on(self, today: Date) -> Result<Date, SalesRuleError> {
        let Some(date) = self.asked else {
            return Ok(today);
        };
        let earliest = today.saturating_sub(Duration::days(MAX_DAYS_BACK));
        if (earliest..=today).contains(&date) {
            return Ok(date);
        }
        Err(SalesRuleError::BusinessDateOutOfRange {
            field: self.field,
            value: calendar_date::format(date),
            earliest: calendar_date::format(earliest),
            today: calendar_date::format(today),
        })
    }
}
