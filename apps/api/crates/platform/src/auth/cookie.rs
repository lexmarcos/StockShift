//! The session cookie: HttpOnly (JS can't read it), SameSite=Lax, and Secure
//! unless explicitly turned off for local plain-HTTP development.

use std::time::Duration;

use axum::http::HeaderValue;
use axum::http::header::{COOKIE, HeaderMap};

use crate::auth::session_token::{SessionToken, TokenError};

pub const SESSION_COOKIE: &str = "stockshift_session";

/// Absolute session lifetime; the database enforces the same `expires_at`.
pub const SESSION_LIFETIME: Duration = Duration::from_secs(30 * 24 * 60 * 60);

#[derive(Debug, Clone, Copy)]
pub struct SessionCookie {
    secure: bool,
}

impl SessionCookie {
    /// Secure by default; `insecure_for_local_http` exists only for 127.0.0.1 dev.
    pub fn secure() -> Self {
        Self { secure: true }
    }

    pub fn insecure_for_local_http() -> Self {
        Self { secure: false }
    }

    /// `Set-Cookie` value carrying a fresh session.
    ///
    /// ```
    /// use platform::auth::{cookie::SessionCookie, session_token::SessionToken};
    /// let header = SessionCookie::secure().issue(&SessionToken::generate().unwrap());
    /// assert!(header.to_str().unwrap().contains("HttpOnly"));
    /// ```
    pub fn issue(&self, token: &SessionToken) -> HeaderValue {
        let max_age = SESSION_LIFETIME.as_secs();
        self.header(&token.encode(), max_age)
    }

    /// `Set-Cookie` value that makes the browser drop the session.
    pub fn clear(&self) -> HeaderValue {
        self.header("", 0)
    }

    /// The session token sent by the browser: `None` when there is no session
    /// cookie, `Err` when one is present but malformed.
    pub fn read(headers: &HeaderMap) -> Option<Result<SessionToken, TokenError>> {
        headers
            .get_all(COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .flat_map(|value| value.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .find(|(name, _)| *name == SESSION_COOKIE)
            .map(|(_, value)| SessionToken::parse(value))
    }

    fn header(&self, value: &str, max_age: u64) -> HeaderValue {
        let secure = if self.secure { "; Secure" } else { "" };
        let cookie = format!(
            "{SESSION_COOKIE}={value}; HttpOnly; SameSite=Lax; Path=/; Max-Age={max_age}{secure}"
        );
        // Only base64url, digits and fixed ASCII go in: always a valid header.
        HeaderValue::from_str(&cookie).unwrap_or_else(|_| HeaderValue::from_static(""))
    }
}
