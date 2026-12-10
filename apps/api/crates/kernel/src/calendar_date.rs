//! Calendar dates as the API reads and writes them: `YYYY-MM-DD`, nothing
//! else (no time, no offset). Shared by lot expiry (inventory) and
//! installment due dates (sales), so both read and print dates alike.

use serde::Serializer;
use time::{Date, Month};

/// A strict `YYYY-MM-DD` that names a real day; anything else is `None`.
///
/// ```
/// use kernel::calendar_date;
/// assert!(calendar_date::parse("2028-02-29").is_some());
/// assert!(calendar_date::parse("2027-02-29").is_none());
/// assert!(calendar_date::parse("2027-2-28").is_none());
/// ```
pub fn parse(raw: &str) -> Option<Date> {
    let mut parts = raw.split('-');
    let (Some(year), Some(month), Some(day), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    let digits =
        |part: &str, len: usize| part.len() == len && part.bytes().all(|b| b.is_ascii_digit());
    if !(digits(year, 4) && digits(month, 2) && digits(day, 2)) {
        return None;
    }
    let (Ok(year), Ok(month), Ok(day)) =
        (year.parse::<i32>(), month.parse::<u8>(), day.parse::<u8>())
    else {
        return None;
    };
    let month = Month::try_from(month).ok()?;
    Date::from_calendar_date(year, month, day).ok()
}

/// ```
/// let day = time::Date::from_calendar_date(2027, time::Month::March, 5).unwrap();
/// assert_eq!(kernel::calendar_date::format(day), "2027-03-05");
/// ```
pub fn format(date: Date) -> String {
    let month = u8::from(date.month());
    format!("{:04}-{month:02}-{:02}", date.year(), date.day())
}

/// serde `serialize_with` for a `Date` field.
pub fn serialize<S: Serializer>(date: &Date, out: S) -> Result<S::Ok, S::Error> {
    out.serialize_str(&format(*date))
}

/// serde `serialize_with` for an `Option<Date>` field (`null` when absent).
pub fn serialize_option<S: Serializer>(date: &Option<Date>, out: S) -> Result<S::Ok, S::Error> {
    match date {
        Some(date) => serialize(date, out),
        None => out.serialize_none(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_formatted_date_parses_back() {
        let mut day = Date::from_calendar_date(1999, Month::December, 25).unwrap_or(Date::MIN);
        for _ in 0..800 {
            assert_eq!(parse(&format(day)), Some(day));
            day = day.next_day().unwrap_or(Date::MAX);
        }
    }
}
