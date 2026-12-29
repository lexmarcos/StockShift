//! `/company/settings`: read by anyone signed in to the company, changed
//! with `settings.manage`.

use axum::extract::State;
use platform::auth::AuthContext;
use platform::http::{AppError, Json, ProblemDetails};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::logo::CompanyLogoView;
use crate::app::IdentityDeps;
use crate::app::settings::{self, CompanySettings, SettingsChanges, SettingsProof};

#[derive(Debug, Serialize, ToSchema)]
pub struct CompanySettingsView {
    /// Units one label of the label printer's roll carries: 1 (code, product
    /// and expiry) or 2 (two halves, code and expiry each, cut apart).
    #[schema(minimum = 1, maximum = 2, example = 1)]
    pub units_per_roll_label: i16,
    /// Printed at the top of the company's receipts; null until one is sent.
    pub logo: Option<CompanyLogoView>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateCompanySettingsRequest {
    /// 1 or 2; absent keeps the current value.
    #[schema(minimum = 1, maximum = 2, example = 2)]
    pub units_per_roll_label: Option<i64>,
}

impl From<CompanySettings> for CompanySettingsView {
    fn from(settings: CompanySettings) -> Self {
        Self {
            units_per_roll_label: settings.units_per_roll_label.count(),
            logo: settings.logo.map(CompanyLogoView::from),
        }
    }
}

/// The company's settings; defaults for a company that never changed them.
#[utoipa::path(get, path = "/company/settings", tag = "company",
    responses((status = 200, body = CompanySettingsView), (status = 401, body = ProblemDetails)))]
pub async fn show_company_settings(
    auth: AuthContext,
    State(deps): State<IdentityDeps>,
) -> Result<Json<CompanySettingsView>, AppError> {
    let current = settings::company_settings(&deps, &auth).await?;
    Ok(Json(current.into()))
}

/// Changes the company's settings for everyone in it.
#[utoipa::path(patch, path = "/company/settings", tag = "company",
    request_body = UpdateCompanySettingsRequest,
    responses(
        (status = 200, body = CompanySettingsView),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing settings.manage"),
        (status = 422, body = ProblemDetails, description = "units_per_roll_label other than 1 or 2")))]
pub async fn update_company_settings(
    proof: SettingsProof,
    State(deps): State<IdentityDeps>,
    Json(body): Json<UpdateCompanySettingsRequest>,
) -> Result<Json<CompanySettingsView>, AppError> {
    let changes = SettingsChanges {
        units_per_roll_label: body.units_per_roll_label,
    };
    let current = settings::change_company_settings(&deps, &proof, changes).await?;
    Ok(Json(current.into()))
}
