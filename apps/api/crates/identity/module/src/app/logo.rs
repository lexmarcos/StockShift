//! The company's logo: holders of `settings.manage` send and remove it,
//! everyone signed in to the company gets it (whoever makes a receipt prints
//! it). One per company; each one sent has its own id, so a browser never
//! shows the one before from its cache.

use identity_domain::{LogoFacts, LogoRuleError};
use platform::auth::AuthContext;
use platform::db::{DbError, TenantTx};
use platform::http::AppError;
use uuid::Uuid;

use super::IdentityDeps;
use super::settings::{self, CompanySettings, SettingsError, SettingsProof};
use crate::infra::logo;

#[derive(Debug, thiserror::Error)]
pub(crate) enum LogoError {
    #[error(transparent)]
    Rule(#[from] LogoRuleError),
    #[error("company logo {0} not found")]
    NotFound(Uuid),
    #[error(transparent)]
    Settings(#[from] SettingsError),
    #[error(transparent)]
    Db(#[from] DbError),
}

pub(crate) struct LogoFile {
    pub content_type: String,
    pub bytes: Vec<u8>,
}

/// Stores `bytes` as the company's logo (checked first: a bad file writes
/// nothing) and returns the settings as they are now.
///
/// ```ignore
/// let settings = send_logo(&deps, &proof, &bytes).await?;
/// ```
pub(crate) async fn send_logo(
    deps: &IdentityDeps,
    proof: &SettingsProof,
    bytes: &[u8],
) -> Result<CompanySettings, LogoError> {
    let facts = LogoFacts::inspect(bytes)?;
    let context = proof.context();
    let mut tx = TenantTx::begin(&deps.db, context).await?;
    logo::replace(tx.conn(), context.tenant_id(), Uuid::now_v7(), facts, bytes).await?;
    let current = settings::read(tx.conn()).await?;
    tx.commit().await?;
    Ok(current)
}

pub(crate) async fn remove_logo(
    deps: &IdentityDeps,
    proof: &SettingsProof,
) -> Result<(), LogoError> {
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    logo::remove(tx.conn()).await?;
    tx.commit().await?;
    Ok(())
}

/// Logo `id`'s bytes, for the caller's company only.
pub(crate) async fn logo_file(
    deps: &IdentityDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Result<LogoFile, LogoError> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let found = logo::file(tx.conn(), id).await?;
    tx.commit().await?;
    let (content_type, bytes) = found.ok_or(LogoError::NotFound(id))?;
    Ok(LogoFile {
        content_type,
        bytes,
    })
}

impl From<LogoError> for AppError {
    fn from(error: LogoError) -> Self {
        match error {
            LogoError::Rule(rule) => rule_error(&rule),
            LogoError::NotFound(id) => Self::NotFound {
                resource: "company logo",
                id: id.to_string(),
            },
            LogoError::Settings(settings) => settings.into(),
            LogoError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}

/// The web words each by its status: 413 too large, 415 another format,
/// 422 an image that can't be read or used.
fn rule_error(rule: &LogoRuleError) -> AppError {
    match rule {
        LogoRuleError::Size(0) => AppError::Validation(rule.to_string()),
        LogoRuleError::Size(_) => AppError::PayloadTooLarge(rule.to_string()),
        LogoRuleError::Format => AppError::UnsupportedMediaType("expected a JPEG or PNG image"),
        LogoRuleError::Header(_) | LogoRuleError::Dimensions { .. } => {
            AppError::Validation(rule.to_string())
        }
    }
}
