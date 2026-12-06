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
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            bind_addr: parse_bind_addr(required("BIND_ADDR")?)?,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_bind_addr_reports_value_and_expected_shape() {
        let error = parse_bind_addr("localhost".into()).unwrap_err();
        assert_eq!(
            error.to_string(),
            "env var BIND_ADDR=\"localhost\" is invalid, expected host:port, e.g. 127.0.0.1:8081"
        );
    }
}
