//! Session tokens: 256 random bits, base64url in the cookie, SHA-256 in the DB.
//! A database leak exposes only hashes, which can't be replayed as cookies.

use std::fmt;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest as _, Sha256};

pub const TOKEN_BYTES: usize = 32;
/// base64url without padding of 32 bytes.
pub const ENCODED_TOKEN_CHARS: usize = 43;

/// The secret the browser holds. `Debug` never prints it.
///
/// ```
/// use platform::auth::session_token::SessionToken;
/// let token = SessionToken::generate().unwrap();
/// let cookie_value = token.encode();
/// assert_eq!(SessionToken::parse(&cookie_value).unwrap().hash(), token.hash());
/// ```
#[derive(Clone, PartialEq, Eq)]
pub struct SessionToken([u8; TOKEN_BYTES]);

/// What `sessions.token_hash` stores and lookups use.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct TokenHash([u8; 32]);

#[derive(Debug, Clone, thiserror::Error, PartialEq, Eq)]
pub enum TokenError {
    /// Carries only the length: the value may be a real (if mangled) secret.
    #[error(
        "session token is malformed: {length} chars, expected {ENCODED_TOKEN_CHARS} base64url chars"
    )]
    Malformed { length: usize },
    #[error("OS random source failed: {0}")]
    Entropy(String),
}

impl SessionToken {
    pub fn generate() -> Result<Self, TokenError> {
        let mut bytes = [0_u8; TOKEN_BYTES];
        getrandom::fill(&mut bytes).map_err(|error| TokenError::Entropy(error.to_string()))?;
        Ok(Self(bytes))
    }

    /// Strict: exactly 43 base64url chars decoding to 32 bytes, nothing else.
    pub fn parse(encoded: &str) -> Result<Self, TokenError> {
        let malformed = TokenError::Malformed {
            length: encoded.len(),
        };
        if encoded.len() != ENCODED_TOKEN_CHARS {
            return Err(malformed);
        }
        let decoded = URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| malformed.clone())?;
        let bytes: [u8; TOKEN_BYTES] = decoded.try_into().map_err(|_| malformed)?;
        Ok(Self(bytes))
    }

    pub fn encode(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.0)
    }

    pub fn hash(&self) -> TokenHash {
        TokenHash(Sha256::digest(self.0).into())
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn from_bytes_for_tests(bytes: [u8; TOKEN_BYTES]) -> Self {
        Self(bytes)
    }
}

impl TokenHash {
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl fmt::Debug for SessionToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SessionToken([REDACTED])")
    }
}

impl fmt::Debug for TokenHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("TokenHash(..)")
    }
}
