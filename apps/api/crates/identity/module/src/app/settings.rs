//! Company settings: everyone signed in to the company reads them (the
//! label overlay prints in the chosen format for whoever prints), and
//! holders of `settings.manage` change them. A company that never changed
//! one has the domain's defaults.

use identity_domain::{SettingsRuleError, UnitsPerRollLabel};
use platform::auth::AuthContext;
use platform::auth::extract::Authorized;
use platform::auth::permission::require::SettingsManage;
use platform::db::{DbError, TenantTx};
use platform::http::AppError;
use sqlx::PgConnection;

use super::IdentityDeps;
use crate::infra::logo::{self, StoredLogo};
use crate::infra::settings;

pub(crate) type SettingsProof = Authorized<SettingsManage>;

/// The company's settings, defaults filled in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CompanySettings {
    pub units_per_roll_label: UnitsPerRollLabel,
    /// Sent and removed apart (`app/logo.rs`); `None` until one is sent.
    pub logo: Option<StoredLogo>,
}

/// Fields to change; `None` keeps the current value.
pub(crate) struct SettingsChanges {
    pub units_per_roll_label: Option<i64>,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum SettingsError {
    #[error(transparent)]
    Rule(#[from] SettingsRuleError),
    /// The column's CHECK makes this unreachable; never a panic if it isn't.
    #[error("stored units_per_roll_label {0} is not 1 or 2")]
    Stored(i16),
    #[error(transparent)]
    Db(#[from] DbError),
}

/// Reads the caller's company's settings.
///
/// ```ignore
/// let settings = company_settings(&deps, &auth).await?;
/// ```
pub(crate) async fn company_settings(
    deps: &IdentityDeps,
    auth: &AuthContext,
) -> Result<CompanySettings, SettingsError> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let current = read(tx.conn()).await?;
    tx.commit().await?;
    Ok(current)
}

/// Applies `changes` (validated first: a bad value writes nothing) and
/// returns the settings as they are now.
///
/// ```ignore
/// let settings = change_company_settings(&deps, &proof, SettingsChanges { units_per_roll_label: Some(2) }).await?;
/// ```
pub(crate) async fn change_company_settings(
    deps: &IdentityDeps,
    proof: &SettingsProof,
    changes: SettingsChanges,
) -> Result<CompanySettings, SettingsError> {
    let units = changes
        .units_per_roll_label
        .map(UnitsPerRollLabel::parse)
        .transpose()?;
    let context = proof.context();
    let mut tx = TenantTx::begin(&deps.db, context).await?;
    if let Some(units) = units {
        settings::set_units_per_roll_label(tx.conn(), context.tenant_id(), units).await?;
    }
    let current = read(tx.conn()).await?;
    tx.commit().await?;
    Ok(current)
}

pub(super) async fn read(conn: &mut PgConnection) -> Result<CompanySettings, SettingsError> {
    let units_per_roll_label = match settings::units_per_roll_label(&mut *conn).await? {
        None => UnitsPerRollLabel::DEFAULT,
        Some(stored) => UnitsPerRollLabel::parse(i64::from(stored))
            .map_err(|_| SettingsError::Stored(stored))?,
    };
    Ok(CompanySettings {
        units_per_roll_label,
        logo: logo::stored(conn).await?,
    })
}

impl From<SettingsError> for AppError {
    fn from(error: SettingsError) -> Self {
        match error {
            SettingsError::Rule(rule) => Self::Validation(rule.to_string()),
            SettingsError::Stored(_) => Self::Internal(error.to_string()),
            SettingsError::Db(db) => Self::Internal(db.to_string()),
        }
    }
}
