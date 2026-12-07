//! Properties of the identity input rules.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use identity_domain::{Email, IdentityRuleError, MAX_EMAIL_CHARS, MAX_NAME_CHARS, Name};
use proptest::prelude::*;

proptest! {
    /// Whatever passes is already in canonical form: parsing it again is a no-op.
    #[test]
    fn email_parsing_is_idempotent(raw in "\\PC{0,40}") {
        if let Ok(email) = Email::parse(&raw) {
            prop_assert_eq!(Email::parse(email.as_str()).unwrap(), email);
        }
    }

    #[test]
    fn accepted_emails_are_canonical(raw in "[ \\t]{0,2}[A-Za-z0-9.+_-]{1,20}@[A-Za-z0-9.-]{1,20}[ \\t]{0,2}") {
        let email = Email::parse(&raw).unwrap();
        prop_assert_eq!(email.as_str(), raw.trim().to_ascii_lowercase());
    }

    #[test]
    fn names_are_trimmed_and_bounded(raw in "\\PC{0,120}") {
        let trimmed = raw.trim();
        let expected_ok = !trimmed.is_empty() && trimmed.chars().count() <= MAX_NAME_CHARS;
        let parsed = Name::parse("display_name", &raw);
        prop_assert_eq!(parsed.is_ok(), expected_ok, "{:?}", parsed);
        if let Ok(name) = parsed {
            prop_assert_eq!(name.as_str(), trimmed);
        }
    }
}

#[test]
fn email_rejections_name_the_value() {
    let cases = [
        "",
        "ana",
        "@acme.com",
        "ana@",
        "a@b@c",
        "ana maria@acme.com",
        "ana@acmé.com",
        "ana\0@acme.com",
    ];
    for raw in cases {
        let error = Email::parse(raw).unwrap_err();
        assert!(
            matches!(error, IdentityRuleError::InvalidEmail { ref value, .. } if value == raw),
            "{raw:?}: {error}"
        );
    }
}

#[test]
fn email_length_limit_is_exact() {
    let at_limit = format!("{}@b.co", "a".repeat(MAX_EMAIL_CHARS - 5));
    assert!(Email::parse(&at_limit).is_ok());
    assert!(Email::parse(&format!("a{at_limit}")).is_err());
}

#[test]
fn names_reject_control_characters() {
    for raw in ["Ana\nMaria", "Ana\0", "Acme\tLtda"] {
        assert!(Name::parse("company_name", raw).is_err(), "{raw:?}");
    }
}

#[test]
fn name_length_limit_is_exact_in_characters() {
    assert!(Name::parse("display_name", &"é".repeat(MAX_NAME_CHARS)).is_ok());
    assert!(Name::parse("display_name", &"é".repeat(MAX_NAME_CHARS + 1)).is_err());
}
