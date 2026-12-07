//! Password and session-token primitives: properties that must hold for any
//! input, plus the cases where a mistake would be a security bug.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "integration test: a failed setup must fail the test"
)]

use std::time::Duration;

use platform::auth::password::{
    HashCost, MAX_PASSWORD_CHARS, MIN_PASSWORD_CHARS, Password, PasswordError, PasswordHash,
    PasswordHasher, PasswordPolicyError,
};
use platform::auth::session_token::{ENCODED_TOKEN_CHARS, SessionToken, TokenError};
use proptest::prelude::*;

fn fast_hasher(slots: usize) -> PasswordHasher {
    PasswordHasher::new(HashCost::FAST_FOR_TESTS, slots, Duration::from_millis(200)).unwrap()
}

fn password(plaintext: &str) -> Password {
    Password::new(plaintext.to_owned()).unwrap()
}

proptest! {
    #[test]
    fn policy_accepts_exactly_10_to_128_chars(plaintext in "\\PC{0,160}") {
        let length = plaintext.chars().count();
        let result = Password::new(plaintext);
        match length {
            n if n < MIN_PASSWORD_CHARS => prop_assert_eq!(result.err(), Some(PasswordPolicyError::TooShort { length })),
            n if n > MAX_PASSWORD_CHARS => prop_assert_eq!(result.err(), Some(PasswordPolicyError::TooLong { length })),
            _ => prop_assert!(result.is_ok()),
        }
    }

    #[test]
    fn password_debug_is_always_redacted(plaintext in "\\PC{10,40}") {
        let rendered = format!("{:?}", Password::new(plaintext).unwrap());
        prop_assert_eq!(rendered, "Password([REDACTED])");
    }

    #[test]
    fn token_round_trips_through_the_cookie_encoding(bytes in any::<[u8; 32]>()) {
        let token = SessionToken::from_bytes_for_tests(bytes);
        let encoded = token.encode();
        prop_assert_eq!(encoded.len(), ENCODED_TOKEN_CHARS);
        prop_assert_eq!(SessionToken::parse(&encoded).unwrap(), token);
    }

    /// One token = exactly one cookie value: anything that parses re-encodes to itself.
    #[test]
    fn parsing_is_canonical(candidate in "[A-Za-z0-9_-]{43}") {
        if let Ok(token) = SessionToken::parse(&candidate) {
            prop_assert_eq!(token.encode(), candidate);
        }
    }

    #[test]
    fn wrong_length_tokens_are_rejected(candidate in "[A-Za-z0-9_-]{0,80}") {
        prop_assume!(candidate.len() != ENCODED_TOKEN_CHARS);
        let length = candidate.len();
        prop_assert_eq!(SessionToken::parse(&candidate).err(), Some(TokenError::Malformed { length }));
    }
}

#[test]
fn non_base64url_characters_are_rejected() {
    for bad in ["+", "/", "=", " ", "é"] {
        let candidate = format!("{}{bad}", "A".repeat(ENCODED_TOKEN_CHARS - bad.len()));
        assert!(
            SessionToken::parse(&candidate).is_err(),
            "accepted {candidate:?}"
        );
    }
}

#[test]
fn token_hash_is_sha256_of_the_raw_bytes() {
    // sha256(32 zero bytes), from `head -c32 /dev/zero | sha256sum`.
    let expected = "66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925";
    let hash = SessionToken::from_bytes_for_tests([0; 32]).hash();
    let hex: String = hash
        .as_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    assert_eq!(hex, expected);
}

#[test]
fn generated_tokens_are_unique_and_redacted() {
    let first = SessionToken::generate().unwrap();
    let second = SessionToken::generate().unwrap();
    assert_ne!(first.hash(), second.hash());
    assert_eq!(format!("{first:?}"), "SessionToken([REDACTED])");
}

#[tokio::test]
async fn hash_verifies_only_the_right_password() {
    let hasher = fast_hasher(2);
    let right = password("correct horse battery");
    let hash = hasher.hash(&right).await.unwrap();

    assert!(hasher.verify(&right, Some(&hash)).await.unwrap());
    assert!(
        !hasher
            .verify(&password("wrong horse battery"), Some(&hash))
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn unknown_user_never_verifies() {
    let hasher = fast_hasher(2);
    assert!(
        !hasher
            .verify(&password("correct horse battery"), None)
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn hashes_are_salted_argon2id_phc_strings() {
    let hasher = fast_hasher(2);
    let secret = password("correct horse battery");

    let first = hasher.hash(&secret).await.unwrap();
    let second = hasher.hash(&secret).await.unwrap();

    assert_ne!(first, second, "same password must hash differently (salt)");
    assert!(first.as_str().starts_with("$argon2id$v=19$"));
    assert_eq!(
        PasswordHash::parse(first.as_str().to_owned()).unwrap(),
        first
    );
}

#[test]
fn only_argon2id_hashes_parse() {
    let foreign = [
        // Well-formed PHC strings of the other argon2 variants: only the
        // argon2id prefix check can reject these.
        "$argon2i$v=19$m=8,t=1,p=1$c2FsdHNhbHRzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        "$argon2d$v=19$m=8,t=1,p=1$c2FsdHNhbHRzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        "$2b$10$abcdefghijklmnopqrstuuJxv7ZGmP0Lb5xN3e2uM0Sa3k3m5i",
        "correct horse battery",
        "$argon2id$garbage",
    ];
    for phc in foreign {
        let error = PasswordHash::parse(phc.to_owned()).unwrap_err();
        assert!(
            matches!(error, PasswordError::MalformedHash { .. }),
            "{phc}: {error}"
        );
        assert!(
            !error.to_string().contains(phc),
            "error leaks the hash: {error}"
        );
    }
}

#[tokio::test]
async fn hashing_fails_fast_when_no_slot_frees_up() {
    let hasher =
        PasswordHasher::new(HashCost::FAST_FOR_TESTS, 0, Duration::from_millis(20)).unwrap();

    let error = hasher
        .hash(&password("correct horse battery"))
        .await
        .unwrap_err();

    assert!(
        matches!(error, PasswordError::Busy { waited_ms: 20 }),
        "{error}"
    );
}

#[test]
fn production_cost_meets_the_owasp_minimum() {
    let cost = HashCost::PRODUCTION;
    assert!(
        cost.memory_kib >= 19_456 && cost.iterations >= 2 && cost.parallelism >= 1,
        "{cost:?}"
    );
}

/// A cancelled caller (client hung up) must not free the slot while argon2
/// is still running, or "send and disconnect" would bypass the cap.
#[tokio::test]
async fn cancelled_hashing_keeps_its_slot_until_argon2_finishes() {
    // Slow enough (hundreds of ms) to still be running when we look.
    let slow = HashCost {
        memory_kib: 65_536,
        iterations: 4,
        parallelism: 1,
    };
    let hasher = PasswordHasher::new(slow, 1, Duration::from_millis(20)).unwrap();
    let started = std::time::Instant::now();
    let first = tokio::spawn({
        let hasher = hasher.clone();
        async move { hasher.hash(&password("correct horse battery")).await }
    });
    tokio::time::sleep(Duration::from_millis(5)).await; // let it take the slot
    first.abort();

    let second = hasher.hash(&password("correct horse battery")).await;

    let elapsed = started.elapsed();
    assert!(
        matches!(second, Err(PasswordError::Busy { .. })),
        "slot was freed by cancellation ({elapsed:?})"
    );
}
