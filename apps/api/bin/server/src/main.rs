//! Composition root: the only crate that knows every module.
//!
//! Usage: `stockshift-server [serve|migrate|openapi]` (default `serve`).

use std::io::Write;
use std::process::ExitCode;

use std::net::SocketAddr;
use std::sync::Arc;

use catalog::{
    LocalPhotoStorage, OPENAI_API_BASE, OpenAiPhotoReader, PhotoStorage, ProductPhotoReader,
    R2PhotoStorage,
};

use platform::auth::cookie::SessionCookie;
use platform::auth::password::{PasswordError, PasswordHasher};
use platform::client_ip::ClientIpSource;
use platform::db::Database;
use platform::http::AllowedOrigins;
use sales::{INFINITEPAY_API_BASE, InfinitePayLinks, PaymentLinkAccount};
use stockshift_server::app;
use stockshift_server::config::{self, Config};
use stockshift_server::photo_config::PhotoStorageChoice;
use stockshift_server::workers::{self, AttemptPruner};

#[derive(Debug, thiserror::Error)]
enum StartupError {
    #[error(transparent)]
    Config(#[from] config::ConfigError),
    #[error(transparent)]
    Telemetry(#[from] platform::telemetry::TelemetryError),
    #[error(transparent)]
    Db(#[from] platform::db::DbError),
    #[error(transparent)]
    Password(#[from] PasswordError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    PhotoStorage(#[from] catalog::StorageError),
    #[error(transparent)]
    PhotoReader(#[from] catalog::ReadingError),
    #[error(transparent)]
    PaymentLinks(#[from] sales::GatewayError),
    #[error("unknown command {0:?}, expected one of: serve, migrate, openapi")]
    UnknownCommand(String),
}

#[tokio::main]
async fn main() -> ExitCode {
    let command = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "serve".to_owned());
    match run(&command).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            // Telemetry may not be installed yet, so report on stderr directly.
            let _ = writeln!(std::io::stderr(), "error: {error}");
            ExitCode::FAILURE
        }
    }
}

async fn run(command: &str) -> Result<(), StartupError> {
    match command {
        "serve" => serve().await,
        "migrate" => migrate().await,
        "openapi" => write_openapi(),
        other => Err(StartupError::UnknownCommand(other.to_owned())),
    }
}

async fn serve() -> Result<(), StartupError> {
    let config = Config::from_env()?;
    platform::telemetry::init()?;
    let db = Database::connect(&config.database_url).await?;
    let listener = tokio::net::TcpListener::bind(config.bind_addr).await?;
    tracing::info!(addr = %config.bind_addr, "listening");
    let photos = photo_storage(&config)?;
    let reader = photo_reader(&config)?;
    let links = payment_links(&config)?;
    let hasher = PasswordHasher::production()?;
    let mut state = app::AppState::new(db, hasher, http_security(config), photos);
    state.catalog.photo_reader = reader;
    state.payment_links = links;
    let pruner = AttemptPruner::spawn(
        state.identity.clone(),
        workers::prune_ticker(workers::PRUNE_ATTEMPTS_EVERY),
    );
    // Connect info gives ClientIp the TCP peer address (rate limiting).
    let service = app::router(state).into_make_service_with_connect_info::<SocketAddr>();
    let served = axum::serve(listener, service)
        .with_graceful_shutdown(shutdown_signal())
        .await;
    pruner.stop().await;
    Ok(served?)
}

fn photo_storage(config: &Config) -> Result<Arc<dyn PhotoStorage>, StartupError> {
    match &config.photo_storage {
        PhotoStorageChoice::Local => {
            let storage = LocalPhotoStorage::open(config.media_dir.clone())?;
            tracing::info!(dir = %config.media_dir.display(), "photo storage ready (local)");
            Ok(Arc::new(storage))
        }
        PhotoStorageChoice::R2(settings) => {
            tracing::info!(bucket = %settings.bucket, "photo storage ready (R2)");
            Ok(Arc::new(R2PhotoStorage::new(settings.clone())?))
        }
    }
}

fn photo_reader(config: &Config) -> Result<Option<Arc<dyn ProductPhotoReader>>, StartupError> {
    let Some(reading) = &config.photo_reading else {
        tracing::info!("photo reading off: OPENAI_API_KEY is not set");
        return Ok(None);
    };
    let reader = OpenAiPhotoReader::new(
        OPENAI_API_BASE,
        reading.api_key.clone(),
        reading.model.clone(),
    )?;
    tracing::info!(model = %reading.model.name, effort = %reading.model.reasoning_effort, "photo reading on");
    Ok(Some(Arc::new(reader)))
}

fn payment_links(config: &Config) -> Result<Option<PaymentLinkAccount>, StartupError> {
    let Some(links) = &config.payment_links else {
        tracing::info!("payment links off: INFINITEPAY_API_KEY is not set");
        return Ok(None);
    };
    if links.settings.webhook_url.is_some() {
        tracing::warn!(
            "INFINITEPAY_WEBHOOK_URL is set, but this version doesn't take InfinitePay's notices yet: sellers confirm payments"
        );
    }
    let gateway = InfinitePayLinks::new(INFINITEPAY_API_BASE, links.settings.clone())?;
    tracing::info!(company = %links.company, "payment links on");
    Ok(Some(PaymentLinkAccount {
        company: links.company,
        gateway: Arc::new(gateway),
    }))
}

fn http_security(config: Config) -> app::HttpSecurity {
    if config.allowed_origins.is_empty() {
        tracing::warn!(
            "ALLOWED_ORIGINS is empty: browsers send Origin on every write, so web signup/login will get 403"
        );
    }
    app::HttpSecurity {
        session_cookie: session_cookie(&config),
        client_ip: client_ip_source(&config),
        allowed_origins: AllowedOrigins::new(config.allowed_origins),
    }
}

fn client_ip_source(config: &Config) -> ClientIpSource {
    if config.trust_x_forwarded_for {
        tracing::info!("client IP taken from the last X-Forwarded-For entry");
        return ClientIpSource::LastForwardedFor;
    }
    ClientIpSource::Peer
}

fn session_cookie(config: &Config) -> SessionCookie {
    if config.cookie_secure {
        return SessionCookie::secure();
    }
    tracing::warn!("COOKIE_SECURE=false: session cookie sent over plain HTTP (local dev only)");
    SessionCookie::insecure_for_local_http()
}

async fn migrate() -> Result<(), StartupError> {
    let config = Config::from_env()?;
    Database::connect(&config.database_url)
        .await?
        .migrate()
        .await?;
    Ok(())
}

fn write_openapi() -> Result<(), StartupError> {
    std::io::stdout().write_all(app::openapi_json().as_bytes())?;
    Ok(())
}

async fn shutdown_signal() {
    if let Err(error) = tokio::signal::ctrl_c().await {
        tracing::error!(%error, "failed to listen for shutdown signal");
    }
}
