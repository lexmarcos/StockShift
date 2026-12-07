use std::net::SocketAddr;

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("missing env var {0}")]
    Missing(&'static str),
    #[error("env var {name}={value:?} is invalid, expected {expected}")]
    Invalid {
        name: &'static str,
        value: String,
        expected: &'static str,
    },
}

/// Runtime configuration, read once at startup and passed down explicitly.
#[derive(Debug, Clone)]
pub struct Config {
    pub database_url: String,
    pub bind_addr: SocketAddr,
    /// `COOKIE_SECURE=false` only for local plain-HTTP development.
    pub cookie_secure: bool,
    /// `ALLOWED_ORIGINS`: comma-separated web origins allowed to write.
    pub allowed_origins: Vec<String>,
    /// `TRUST_X_FORWARDED_FOR=true` only behind our own reverse proxy.
    pub trust_x_forwarded_for: bool,
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            bind_addr: parse_bind_addr(required("BIND_ADDR")?)?,
            cookie_secure: parse_cookie_secure(std::env::var("COOKIE_SECURE").ok())?,
            allowed_origins: parse_origins(std::env::var("ALLOWED_ORIGINS").unwrap_or_default())?,
            trust_x_forwarded_for: parse_flag(
                "TRUST_X_FORWARDED_FOR",
                std::env::var("TRUST_X_FORWARDED_FOR").ok(),
                false,
            )?,
        })
    }
}

fn required(name: &'static str) -> Result<String, ConfigError> {
    std::env::var(name).map_err(|_| ConfigError::Missing(name))
}

fn parse_bind_addr(value: String) -> Result<SocketAddr, ConfigError> {
    value.parse().map_err(|_| ConfigError::Invalid {
        name: "BIND_ADDR",
        value,
        expected: "host:port, e.g. 127.0.0.1:8081",
    })
}

/// Secure unless explicitly "false": forgetting the variable can't weaken it.
fn parse_cookie_secure(value: Option<String>) -> Result<bool, ConfigError> {
    parse_flag("COOKIE_SECURE", value, true)
}

/// `true`/`false`, or `default` when unset. Anything else fails startup.
fn parse_flag(
    name: &'static str,
    value: Option<String>,
    default: bool,
) -> Result<bool, ConfigError> {
    match value.as_deref() {
        None => Ok(default),
        Some("true") => Ok(true),
        Some("false") => Ok(false),
        Some(other) => Err(ConfigError::Invalid {
            name,
            value: other.to_owned(),
            expected: "true or false",
        }),
    }
}

fn parse_origins(value: String) -> Result<Vec<String>, ConfigError> {
    value
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(|origin| {
            let scheme_ok = origin.starts_with("https://") || origin.starts_with("http://");
            if scheme_ok && !origin.ends_with('/') {
                return Ok(origin.to_owned());
            }
            Err(ConfigError::Invalid {
                name: "ALLOWED_ORIGINS",
                value: origin.to_owned(),
                expected: "scheme://host[:port] without a trailing slash",
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookie_is_secure_unless_explicitly_disabled() {
        assert!(parse_cookie_secure(None).unwrap());
        assert!(parse_cookie_secure(Some("true".into())).unwrap());
        assert!(!parse_cookie_secure(Some("false".into())).unwrap());
        assert!(parse_cookie_secure(Some("no".into())).is_err());
    }

    #[test]
    fn forwarded_for_is_untrusted_unless_enabled() {
        assert!(!parse_flag("TRUST_X_FORWARDED_FOR", None, false).unwrap());
        assert!(parse_flag("TRUST_X_FORWARDED_FOR", Some("true".into()), false).unwrap());
        assert!(parse_flag("TRUST_X_FORWARDED_FOR", Some("yes".into()), false).is_err());
    }

    #[test]
    fn origins_are_trimmed_and_validated() {
        let parsed = parse_origins(" http://localhost:5173, https://app.test ".into()).unwrap();
        assert_eq!(parsed, ["http://localhost:5173", "https://app.test"]);
        assert!(parse_origins("https://app.test/".into()).is_err());
        assert!(parse_origins("app.test".into()).is_err());
        assert!(parse_origins(String::new()).unwrap().is_empty());
    }

    #[test]
    fn invalid_bind_addr_reports_value_and_expected_shape() {
        let error = parse_bind_addr("localhost".into()).unwrap_err();
        assert_eq!(
            error.to_string(),
            "env var BIND_ADDR=\"localhost\" is invalid, expected host:port, e.g. 127.0.0.1:8081"
        );
    }
}
