use tracing_subscriber::EnvFilter;

#[derive(Debug, thiserror::Error)]
#[error("failed to install tracing subscriber: {0}")]
pub struct TelemetryError(String);

/// Installs the JSON tracing subscriber. Level comes from `RUST_LOG` (default `info`).
///
/// ```ignore
/// platform::telemetry::init()?;
/// ```
pub fn init() -> Result<(), TelemetryError> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(filter)
        .with_current_span(true)
        .try_init()
        .map_err(|error| TelemetryError(error.to_string()))
}
