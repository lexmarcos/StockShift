//! Credentials of the outbound adapters (OpenAI and InfinitePay keys, R2
//! secret).

use std::fmt;

/// A secret that never prints: `Debug` is `[REDACTED]` and there is no
/// `Display`, so a config or adapter in a log line can't leak it.
///
/// ```
/// let key = platform::secret::SecretText::new("sk-test".to_owned());
/// assert_eq!(format!("{key:?}"), "[REDACTED]");
/// assert_eq!(key.expose(), "sk-test");
/// ```
#[derive(Clone, PartialEq, Eq)]
pub struct SecretText(String);

impl SecretText {
    pub fn new(value: String) -> Self {
        Self(value)
    }

    /// The value, for the one place that sends it (a request header or a
    /// signature).
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SecretText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}
