//! `/reports/*` of the stock: expiry, value and losses (the others are the
//! sales'). All need `reports.view`; costs also `costs.view`. Everything is
//! limited to the caller's stores by the database; `store_id` narrows it to
//! one of them.

use axum::extract::State;
use kernel::DatePeriod;
use platform::http::{AppError, Json, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::app::report_views::{ExpiringReport, LossesReport, StockValue};
use crate::app::{InventoryDeps, ReportProof, expiring, losses, stock_value};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ExpiringReportQuery {
    /// Only this store.
    pub store_id: Option<Uuid>,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct StockValueQuery {
    /// Only this store.
    pub store_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct LossesQuery {
    /// First day, `YYYY-MM-DD`.
    #[param(value_type = String, format = Date, example = "2026-12-01")]
    pub from: String,
    /// Last day, included; at most 366 days in all.
    #[param(value_type = String, format = Date, example = "2026-12-31")]
    pub to: String,
    /// Only this store.
    pub store_id: Option<Uuid>,
}

/// Units in stock that expired or expire within 90 days, per lot and store,
/// 30 per page.
#[utoipa::path(get, path = "/reports/expiring", tag = "reports", params(ExpiringReportQuery),
    responses(
        (status = 200, body = ExpiringReport),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn expiring_report(
    proof: ReportProof,
    State(deps): State<InventoryDeps>,
    Query(query): Query<ExpiringReportQuery>,
) -> Result<Json<ExpiringReport>, AppError> {
    let cursor = query.cursor.as_deref();
    Ok(Json(
        expiring::expiring(&deps, &proof, query.store_id, cursor).await?,
    ))
}

/// What the stock is worth now, at cost and at today's sale prices, by store
/// and by brand.
#[utoipa::path(get, path = "/reports/stock-value", tag = "reports", params(StockValueQuery),
    responses(
        (status = 200, body = StockValue),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn stock_value(
    proof: ReportProof,
    State(deps): State<InventoryDeps>,
    Query(query): Query<StockValueQuery>,
) -> Result<Json<StockValue>, AppError> {
    Ok(Json(
        stock_value::stock_value(&deps, &proof, query.store_id).await?,
    ))
}

/// Units written off in a period, by reason; given away and used by the
/// company apart from losses.
#[utoipa::path(get, path = "/reports/losses", tag = "reports", params(LossesQuery),
    responses(
        (status = 200, body = LossesReport),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails, description = "Bad dates, or more than 366 days")))]
pub async fn losses(
    proof: ReportProof,
    State(deps): State<InventoryDeps>,
    Query(query): Query<LossesQuery>,
) -> Result<Json<LossesReport>, AppError> {
    let period = DatePeriod::parse(&query.from, &query.to)
        .map_err(|error| AppError::Validation(error.to_string()))?;
    Ok(Json(
        losses::losses(&deps, &proof, period, query.store_id).await?,
    ))
}
