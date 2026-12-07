//! Password policy and argon2id hashing.
//!
//! Hashing is deliberately slow CPU work reachable WITHOUT authentication
//! (signup, login), so it runs on tokio's blocking pool behind a semaphore:
//! a flood of logins can't starve the async workers, and callers that can't
//! get a slot in time fail fast with `Busy` instead of queueing forever.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use argon2::password_hash::phc::PasswordHash as PhcHash;
use argon2::password_hash::{PasswordHasher as _, PasswordVerifier as _};
use argon2::{Algorithm, Argon2, Params, Version};
use tokio::sync::Semaphore;

/// NIST SP 800-63B: at least 8; we ask 10. The upper bound caps hashing input.
pub const MIN_PASSWORD_CHARS: usize = 10;
pub const MAX_PASSWORD_CHARS: usize = 128;

/// A plaintext password. Never printed: `Debug` shows `[REDACTED]`, and there
/// is no `Display` or `Serialize`.
///
/// ```
/// let password = platform::auth::password::Password::new("correct horse battery".into()).unwrap();
/// assert_eq!(format!("{password:?}"), "Password([REDACTED])");
/// ```
#[derive(Clone)]
pub struct Password(String);

/// Policy violations carry the length, never the password itself.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum PasswordPolicyError {
    #[error("password has {length} characters, expected at least {MIN_PASSWORD_CHARS}")]
    TooShort { length: usize },
    #[error("password has {length} characters, expected at most {MAX_PASSWORD_CHARS}")]
    TooLong { length: usize },
}

impl Password {
    pub fn new(plaintext: String) -> Result<Self, PasswordPolicyError> {
        let length = plaintext.chars().count();
        if length < MIN_PASSWORD_CHARS {
            return Err(PasswordPolicyError::TooShort { length });
        }
        if length > MAX_PASSWORD_CHARS {
            return Err(PasswordPolicyError::TooLong { length });
        }
        Ok(Self(plaintext))
    }

    /// Same text. For "the new password must differ from the current one":
    /// both sides come from the caller's own request, so the comparison's
    /// timing reveals nothing they don't already know. Not for stored secrets.
    ///
    /// ```
    /// use platform::auth::password::Password;
    /// let current = Password::new("correct horse battery".into()).unwrap();
    /// assert!(current.is_same_as(&Password::new("correct horse battery".into()).unwrap()));
    /// assert!(!current.is_same_as(&Password::new("correct horse battery!".into()).unwrap()));
    /// ```
    pub fn is_same_as(&self, other: &Password) -> bool {
        self.0 == other.0
    }
}

impl fmt::Debug for Password {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Password([REDACTED])")
    }
}

/// Readable without ambiguity when handed over by voice or on paper: no
/// `i`/`l`/`1`, `o`/`0`. 31 symbols; 16 of them carry ~79 bits of entropy.
const TEMPORARY_ALPHABET: [char; 31] = [
    'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'j', 'k', 'm', 'n', 'p', 'q', 'r', 's', 't', 'u', 'v',
    'w', 'x', 'y', 'z', '2', '3', '4', '5', '6', '7', '8', '9',
];
const TEMPORARY_GROUPS: usize = 4;
const TEMPORARY_GROUP_CHARS: usize = 4;

/// A server-generated password for a user who must replace it on first
/// login. The manager sees it once, in the response that created it; only
/// its hash is stored. Format `abcd-efgh-jkmn-pqrs`.
///
/// ```
/// use platform::auth::password::TemporaryPassword;
/// let temporary = TemporaryPassword::generate().unwrap();
/// assert_eq!(format!("{temporary:?}"), "TemporaryPassword([REDACTED])");
/// assert_eq!(temporary.reveal().as_str().len(), 19);
/// ```
pub struct TemporaryPassword(Password);

impl TemporaryPassword {
    pub fn generate() -> Result<Self, PasswordError> {
        let mut symbols = Vec::with_capacity(TEMPORARY_GROUPS * TEMPORARY_GROUP_CHARS);
        while symbols.len() < TEMPORARY_GROUPS * TEMPORARY_GROUP_CHARS {
            let mut bytes = [0_u8; 32];
            getrandom::fill(&mut bytes)
                .map_err(|error| PasswordError::Entropy(error.to_string()))?;
            symbols.extend(bytes.into_iter().filter_map(temporary_symbol));
        }
        let groups: Vec<String> = symbols
            .chunks(TEMPORARY_GROUP_CHARS)
            .take(TEMPORARY_GROUPS)
            .map(|group| group.iter().collect())
            .collect();
        Ok(Self(Password(groups.join("-"))))
    }

    /// The password to hash.
    pub fn password(&self) -> &Password {
        &self.0
    }

    /// The plaintext for the one response that hands it to the manager.
    /// Consumes `self`: nothing else can read it afterwards.
    pub fn reveal(self) -> RevealedPassword {
        RevealedPassword(self.0.0)
    }
}

impl fmt::Debug for TemporaryPassword {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("TemporaryPassword([REDACTED])")
    }
}

/// Maps a random byte to a symbol without bias: bytes past the largest
/// multiple of the alphabet size are dropped, so each symbol has exactly 8.
fn temporary_symbol(byte: u8) -> Option<char> {
    let size = TEMPORARY_ALPHABET.len();
    let usable = 256 - 256 % size;
    let index = usize::from(byte);
    (index < usable)
        .then(|| TEMPORARY_ALPHABET.get(index % size).copied())
        .flatten()
}

/// A temporary password on its way out in a response body. Serializes as a
/// plain string; `Debug` is redacted and there is no `Display`, so logging
/// the response DTO can't leak it.
#[derive(Clone, serde::Serialize, utoipa::ToSchema)]
#[serde(transparent)]
#[schema(value_type = String, format = Password)]
pub struct RevealedPassword(String);

impl RevealedPassword {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for RevealedPassword {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RevealedPassword([REDACTED])")
    }
}

/// A password as it arrives in a request body, before the policy check.
/// Request DTOs use this instead of `String`, so deriving `Debug` on a DTO
/// can't leak it.
#[derive(Clone, serde::Deserialize, utoipa::ToSchema)]
#[serde(transparent)]
#[schema(value_type = String, format = Password)]
pub struct RawPassword(String);

impl RawPassword {
    pub fn into_password(self) -> Result<Password, PasswordPolicyError> {
        Password::new(self.0)
    }
}

impl fmt::Debug for RawPassword {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RawPassword([REDACTED])")
    }
}

/// An argon2id PHC string (`$argon2id$v=19$...`), as stored in `users.password_hash`.
#[derive(Clone, PartialEq, Eq)]
pub struct PasswordHash(String);

impl PasswordHash {
    /// Accepts only well-formed argon2id PHC strings (the DB CHECK agrees).
    pub fn parse(phc: String) -> Result<Self, PasswordError> {
        if !phc.starts_with("$argon2id$") || PhcHash::new(&phc).is_err() {
            return Err(PasswordError::MalformedHash {
                prefix: phc_prefix(&phc),
            });
        }
        Ok(Self(phc))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for PasswordHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("PasswordHash([REDACTED])")
    }
}

/// Only the algorithm part, so errors stay useful without leaking the hash.
fn phc_prefix(phc: &str) -> String {
    phc.split('$')
        .nth(1)
        .unwrap_or_default()
        .chars()
        .take(12)
        .collect()
}

#[derive(Debug, thiserror::Error)]
pub enum PasswordError {
    #[error("password hashing busy: no slot free after {waited_ms} ms")]
    Busy { waited_ms: u128 },
    #[error("stored hash is not an argon2id PHC string (algorithm field {prefix:?})")]
    MalformedHash { prefix: String },
    #[error("argon2 failed: {0}")]
    Argon2(String),
    #[error("hashing task died: {0}")]
    Task(String),
    #[error("OS random source failed: {0}")]
    Entropy(String),
}

/// argon2id cost parameters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HashCost {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

impl HashCost {
    /// OWASP Password Storage Cheat Sheet minimum for argon2id.
    pub const PRODUCTION: Self = Self {
        memory_kib: 19_456,
        iterations: 2,
        parallelism: 1,
    };

    /// Cheapest valid cost, so tests stay fast. Never for real passwords.
    #[cfg(any(test, feature = "test-support"))]
    pub const FAST_FOR_TESTS: Self = Self {
        memory_kib: 8,
        iterations: 1,
        parallelism: 1,
    };

    fn argon2(self) -> Result<Argon2<'static>, PasswordError> {
        let params = Params::new(self.memory_kib, self.iterations, self.parallelism, None)
            .map_err(|error| PasswordError::Argon2(error.to_string()))?;
        Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
    }
}

/// Hashes and verifies passwords off the async workers, with bounded parallelism.
/// Cheap to clone; inject it through `AppState`.
///
/// ```ignore
/// let hasher = PasswordHasher::production()?;
/// let hash = hasher.hash(&password).await?;
/// assert!(hasher.verify(&password, Some(&hash)).await?);
/// ```
#[derive(Clone)]
pub struct PasswordHasher {
    inner: Arc<HasherInner>,
}

struct HasherInner {
    argon2: Argon2<'static>,
    slots: Arc<Semaphore>,
    max_wait: Duration,
    /// Verified against when the email is unknown, so "no such user" costs the
    /// same time as "wrong password" (no account enumeration by timing).
    decoy: PhcString,
}

type PhcString = String;

impl fmt::Debug for PasswordHasher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PasswordHasher").finish_non_exhaustive()
    }
}

impl PasswordHasher {
    pub fn new(
        cost: HashCost,
        max_parallel: usize,
        max_wait: Duration,
    ) -> Result<Self, PasswordError> {
        let argon2 = cost.argon2()?;
        let decoy = hash_blocking(&argon2, b"decoy password, never matches")?;
        let slots = Arc::new(Semaphore::new(max_parallel));
        Ok(Self {
            inner: Arc::new(HasherInner {
                argon2,
                slots,
                max_wait,
                decoy,
            }),
        })
    }

    /// Production cost, one slot per CPU, 5 s maximum wait for a slot.
    pub fn production() -> Result<Self, PasswordError> {
        let cpus = std::thread::available_parallelism().map_or(1, usize::from);
        Self::new(HashCost::PRODUCTION, cpus, Duration::from_secs(5))
    }

    pub async fn hash(&self, password: &Password) -> Result<PasswordHash, PasswordError> {
        let plaintext = password.0.clone();
        let phc = self
            .run(move |inner| hash_blocking(&inner.argon2, plaintext.as_bytes()))
            .await?;
        Ok(PasswordHash(phc))
    }

    /// `stored = None` (unknown email) still spends a full verification and returns false.
    pub async fn verify(
        &self,
        password: &Password,
        stored: Option<&PasswordHash>,
    ) -> Result<bool, PasswordError> {
        let plaintext = password.0.clone();
        let known = stored.is_some();
        let target = stored.map(|hash| hash.0.clone());
        let matches = self
            .run(move |inner| {
                let phc = target.as_deref().unwrap_or(&inner.decoy);
                verify_blocking(&inner.argon2, plaintext.as_bytes(), phc)
            })
            .await?;
        Ok(known && matches)
    }

    async fn run<T, F>(&self, work: F) -> Result<T, PasswordError>
    where
        T: Send + 'static,
        F: FnOnce(&HasherInner) -> Result<T, PasswordError> + Send + 'static,
    {
        let inner = Arc::clone(&self.inner);
        let waited = inner.max_wait;
        let slot = tokio::time::timeout(waited, Arc::clone(&inner.slots).acquire_owned())
            .await
            .map_err(|_| PasswordError::Busy {
                waited_ms: waited.as_millis(),
            })?
            .map_err(|error| PasswordError::Task(error.to_string()))?;
        // The slot moves into the blocking task: if the caller is cancelled
        // (client hung up), argon2 keeps running and so does the slot, so
        // "send and disconnect" can't exceed the cap.
        tokio::task::spawn_blocking(move || {
            let result = work(&inner);
            drop(slot);
            result
        })
        .await
        .map_err(|error| PasswordError::Task(error.to_string()))?
    }
}

fn hash_blocking(argon2: &Argon2<'static>, plaintext: &[u8]) -> Result<PhcString, PasswordError> {
    argon2
        .hash_password(plaintext)
        .map(|phc| phc.to_string())
        .map_err(|error| PasswordError::Argon2(error.to_string()))
}

fn verify_blocking(
    argon2: &Argon2<'static>,
    plaintext: &[u8],
    phc: &str,
) -> Result<bool, PasswordError> {
    let parsed = PhcHash::new(phc).map_err(|_| PasswordError::MalformedHash {
        prefix: phc_prefix(phc),
    })?;
    Ok(argon2.verify_password(plaintext, &parsed).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Exhaustive over every byte: each symbol is reachable exactly as often
    /// as every other (no modulo bias), and only the tail is dropped.
    #[test]
    fn temporary_symbols_are_unbiased() {
        let mut counts = std::collections::BTreeMap::new();
        for byte in 0..=u8::MAX {
            if let Some(symbol) = temporary_symbol(byte) {
                *counts.entry(symbol).or_insert(0) += 1;
            }
        }
        assert_eq!(counts.len(), TEMPORARY_ALPHABET.len());
        assert!(counts.values().all(|&count| count == 8), "{counts:?}");
        assert_eq!(temporary_symbol(247), Some('9'));
        assert_eq!(temporary_symbol(248), None);
    }

    #[test]
    fn temporary_passwords_fit_the_policy_and_the_format() {
        let mut seen = std::collections::BTreeSet::new();
        for _ in 0..500 {
            let text = TemporaryPassword::generate().unwrap().reveal().0;
            assert!(Password::new(text.clone()).is_ok(), "{text}");
            let groups: Vec<&str> = text.split('-').collect();
            assert_eq!(groups.len(), TEMPORARY_GROUPS, "{text}");
            for group in groups {
                assert_eq!(group.chars().count(), TEMPORARY_GROUP_CHARS, "{text}");
                assert!(
                    group.chars().all(|c| TEMPORARY_ALPHABET.contains(&c)),
                    "{text}"
                );
            }
            assert!(seen.insert(text), "duplicate temporary password");
        }
    }
}
