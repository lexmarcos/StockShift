//! Identity rules with no I/O: what a valid email, person name and company
//! name are. Each type's rules are at least as strict as the matching table
//! CHECK, so a value that passes here never fails in Postgres (a test in the
//! identity module asserts it against the real database).

use std::fmt;

mod logo;
mod settings;

pub use logo::{LogoFacts, LogoFormat, LogoRuleError, MAX_LOGO_BYTES, MAX_LOGO_SIDE};
pub use settings::{SettingsRuleError, UnitsPerRollLabel};

pub const MAX_EMAIL_CHARS: usize = 254;
pub const MAX_NAME_CHARS: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IdentityRuleError {
    #[error("email {value:?} is invalid: {reason}")]
    InvalidEmail { value: String, reason: &'static str },
    #[error("{field} {value:?} is invalid: {reason}")]
    InvalidName {
        field: &'static str,
        value: String,
        reason: &'static str,
    },
}

/// Lowercase, trimmed, ASCII-only `local@domain`.
///
/// ASCII-only on purpose: Rust's and Postgres' `lower()` disagree on some
/// Unicode letters, which would make the DB CHECK reject what Rust accepted.
///
/// ```
/// let email = identity_domain::Email::parse(" Ana@Acme.COM ").unwrap();
/// assert_eq!(email.as_str(), "ana@acme.com");
/// ```
#[derive(Clone, PartialEq, Eq)]
pub struct Email(String);

impl Email {
    pub fn parse(raw: &str) -> Result<Self, IdentityRuleError> {
        let invalid = |reason| IdentityRuleError::InvalidEmail {
            value: raw.to_owned(),
            reason,
        };
        let email = raw.trim().to_ascii_lowercase();
        if email.len() > MAX_EMAIL_CHARS {
            return Err(invalid("longer than 254 characters"));
        }
        if !email.chars().all(|c| c.is_ascii_graphic()) {
            return Err(invalid("only ASCII letters, digits and symbols, no spaces"));
        }
        match email.split_once('@') {
            Some((local, domain))
                if !local.is_empty() && !domain.is_empty() && !domain.contains('@') =>
            {
                Ok(Self(email))
            }
            _ => Err(invalid("expected exactly one @ with text on both sides")),
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Email {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Email({:?})", self.0)
    }
}

/// A trimmed, non-empty, single-line name of at most 100 characters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Name(String);

impl Name {
    /// `field` names the input in the error ("display_name", "company_name").
    pub fn parse(field: &'static str, raw: &str) -> Result<Self, IdentityRuleError> {
        let invalid = |reason| IdentityRuleError::InvalidName {
            field,
            value: raw.to_owned(),
            reason,
        };
        let name = raw.trim();
        if name.is_empty() {
            return Err(invalid("must not be blank"));
        }
        if name.chars().count() > MAX_NAME_CHARS {
            return Err(invalid("longer than 100 characters"));
        }
        if name.chars().any(char::is_control) {
            return Err(invalid(
                "must not contain control characters or line breaks",
            ));
        }
        Ok(Self(name.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}
