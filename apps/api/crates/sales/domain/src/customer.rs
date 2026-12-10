//! Customers: a name and an optional Brazilian phone. Mirrors the
//! `customers` CHECKs (migration 0020): the name follows `catalog_text_ok`
//! (1..120 characters), the phone `sales_phone_is_valid`.

use catalog_domain::{FreeText, MAX_NOTE_CHARS};

use crate::SalesRuleError;

pub const MAX_CUSTOMER_NAME_CHARS: usize = 120;

/// A customer's name: trimmed, single line, 1..120 characters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomerName(FreeText);

impl CustomerName {
    /// ```
    /// let name = sales_domain::CustomerName::parse(" Maria José ").unwrap();
    /// assert_eq!(name.as_str(), "Maria José");
    /// ```
    pub fn parse(raw: &str) -> Result<Self, SalesRuleError> {
        Ok(Self(FreeText::parse(
            "name",
            raw,
            MAX_CUSTOMER_NAME_CHARS,
            false,
        )?))
    }

    pub fn as_str(&self) -> &str {
        self.0.as_str()
    }
}

/// A sale's note or a cancellation's reason (`field`): blank = none, up to
/// 500 characters, line breaks allowed.
pub fn parse_note(
    field: &'static str,
    raw: Option<&str>,
) -> Result<Option<FreeText>, SalesRuleError> {
    Ok(FreeText::parse_optional(field, raw, MAX_NOTE_CHARS, true)?)
}

/// A Brazilian phone as digits only: area code (2 digits, neither 0) and an
/// 8-digit landline starting with 2..5 or a 9-digit mobile starting with 9.
///
/// Input may carry spaces, `()`, `-`, `.` and `+`; a leading country code
/// 55 (12 or 13 digits) and a leading trunk 0 (11 or 12 digits) are
/// dropped. Area codes never start with 0 and are never 55 + 10 digits, so
/// both are unambiguous.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Phone(String);

impl Phone {
    /// ```
    /// use sales_domain::Phone;
    /// assert_eq!(Phone::parse("+55 (84) 99876-5432").unwrap().as_str(), "84998765432");
    /// assert_eq!(Phone::parse("084 3321-1234").unwrap().as_str(), "8433211234");
    /// assert!(Phone::parse("84 8876-5432 ramal 2").is_err());
    /// ```
    pub fn parse(raw: &str) -> Result<Self, SalesRuleError> {
        let refused = || SalesRuleError::Phone(raw.to_owned());
        if !raw
            .chars()
            .all(|c| c.is_ascii_digit() || " ()-.+".contains(c))
        {
            return Err(refused());
        }
        let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
        let national = strip_prefixes(&digits);
        if !is_national_number(national) {
            return Err(refused());
        }
        Ok(Self(national.to_owned()))
    }

    /// `None` and blank input both mean no phone.
    pub fn parse_optional(raw: Option<&str>) -> Result<Option<Self>, SalesRuleError> {
        match raw {
            Some(raw) if !raw.trim().is_empty() => Self::parse(raw).map(Some),
            _ => Ok(None),
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

fn strip_prefixes(digits: &str) -> &str {
    let national = match digits.strip_prefix("55") {
        Some(rest) if matches!(digits.len(), 12 | 13) => rest,
        _ => digits,
    };
    match national.strip_prefix('0') {
        Some(rest) if matches!(national.len(), 11 | 12) => rest,
        _ => national,
    }
}

/// Mirrors `sales_phone_is_valid`: `^[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})$`.
fn is_national_number(digits: &str) -> bool {
    let bytes = digits.as_bytes();
    let area_ok = bytes.iter().take(2).all(|b| (b'1'..=b'9').contains(b));
    let subscriber = match bytes.get(2) {
        Some(b'9') => digits.len() == 11,
        Some(b'2'..=b'5') => digits.len() == 10,
        _ => false,
    };
    area_ok && subscriber && digits.bytes().all(|b| b.is_ascii_digit())
}
