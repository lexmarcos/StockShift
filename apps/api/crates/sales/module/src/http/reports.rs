//! `/reports/*` of the sales: the month, by brand, by product, fiado and
//! what is running low (the stock ones are inventory's). All need
//! `reports.view`; profit also `costs.view`. Everything is limited to the
//! caller's stores by the database; `store_id` narrows it to one of them.

use axum::extract::State;
use kernel::DatePeriod;
use platform::http::{AppError, Json, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::app::report_views::{
    FiadoReport, MonthReport, RunningLow, SalesByBrand, SalesByProduct, SalesOrder,
};
use crate::app::sales_ranking::{self, RankingQuery};
use crate::app::{ReportProof, SalesDeps, fiado_report, month_report, running_low};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct MonthReportQuery {
    /// `YYYY-MM`, up to the current month (the default).
    #[param(example = "2026-12")]
    pub month: Option<String>,
    /// Only this store.
    pub store_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SalesByBrandQuery {
    /// First day, `YYYY-MM-DD`.
    #[param(value_type = String, format = Date, example = "2026-12-01")]
    pub from: String,
    /// Last day, included; at most 366 days in all.
    #[param(value_type = String, format = Date, example = "2026-12-31")]
    pub to: String,
    /// Only this store.
    pub store_id: Option<Uuid>,
    /// The most first; `net` by default. `profit` needs `costs.view`.
    #[param(inline)]
    pub order_by: Option<SalesOrder>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SalesByProductQuery {
    /// First day, `YYYY-MM-DD`.
    #[param(value_type = String, format = Date, example = "2026-12-01")]
    pub from: String,
    /// Last day, included; at most 366 days in all.
    #[param(value_type = String, format = Date, example = "2026-12-31")]
    pub to: String,
    /// Only this store.
    pub store_id: Option<Uuid>,
    /// The most first; `net` by default. `profit` needs `costs.view`.
    #[param(inline)]
    pub order_by: Option<SalesOrder>,
    /// `next_cursor` from the previous page, with the same `order_by`.
    pub cursor: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ReportPageQuery {
    /// Only this store.
    pub store_id: Option<Uuid>,
    /// `next_cursor` from the previous page.
    pub cursor: Option<String>,
}

fn ranking(
    (from, to): (&str, &str),
    store: Option<Uuid>,
    order: Option<SalesOrder>,
) -> Result<RankingQuery, AppError> {
    let period =
        DatePeriod::parse(from, to).map_err(|error| AppError::Validation(error.to_string()))?;
    Ok(RankingQuery {
        period,
        store,
        order: order.unwrap_or_default(),
    })
}

/// A month's sales, money received and profit against the month before, and
/// today's sales. Days are the business dates (`sold_on`, `received_on`, the
/// day of a cancellation) in America/Fortaleza.
#[utoipa::path(get, path = "/reports/month", tag = "reports", params(MonthReportQuery),
    responses(
        (status = 200, body = MonthReport),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails, description = "Not a month, or one that hasn't started")))]
pub async fn month_report(
    proof: ReportProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<MonthReportQuery>,
) -> Result<Json<MonthReport>, AppError> {
    let month = query.month.as_deref();
    Ok(Json(
        month_report::month_report(&deps, &proof, month, query.store_id).await?,
    ))
}

/// What was sold in a period, by brand (every brand, unpaged).
#[utoipa::path(get, path = "/reports/sales-by-brand", tag = "reports", params(SalesByBrandQuery),
    responses(
        (status = 200, body = SalesByBrand),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view, or costs.view to order by profit"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails, description = "Bad dates, or more than 366 days")))]
pub async fn sales_by_brand(
    proof: ReportProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<SalesByBrandQuery>,
) -> Result<Json<SalesByBrand>, AppError> {
    let asked = ranking((&query.from, &query.to), query.store_id, query.order_by)?;
    Ok(Json(sales_ranking::by_brand(&deps, &proof, asked).await?))
}

/// What was sold in a period, by product variant, 30 per page.
#[utoipa::path(get, path = "/reports/sales-by-product", tag = "reports", params(SalesByProductQuery),
    responses(
        (status = 200, body = SalesByProduct),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view, or costs.view to order by profit"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails, description = "Bad dates or cursor, or more than 366 days")))]
pub async fn sales_by_product(
    proof: ReportProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<SalesByProductQuery>,
) -> Result<Json<SalesByProduct>, AppError> {
    let asked = ranking((&query.from, &query.to), query.store_id, query.order_by)?;
    let cursor = query.cursor.as_deref();
    Ok(Json(
        sales_ranking::by_product(&deps, &proof, asked, cursor).await?,
    ))
}

/// What customers owe: totals, and who owes it, late first, 30 per page.
/// Totals and customers agree with `/receivables/late` and the accounts.
#[utoipa::path(get, path = "/reports/fiado", tag = "reports", params(ReportPageQuery),
    responses(
        (status = 200, body = FiadoReport),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn fiado_report(
    proof: ReportProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<ReportPageQuery>,
) -> Result<Json<FiadoReport>, AppError> {
    let cursor = query.cursor.as_deref();
    Ok(Json(
        fiado_report::fiado_report(&deps, &proof, query.store_id, cursor).await?,
    ))
}

/// Variants to buy again: sold in the last 60 days against what is left in
/// the store, 30 per page.
#[utoipa::path(get, path = "/reports/running-low", tag = "reports", params(ReportPageQuery),
    responses(
        (status = 200, body = RunningLow),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing reports.view"),
        (status = 404, body = ProblemDetails, description = "Unknown store"),
        (status = 422, body = ProblemDetails)))]
pub async fn running_low(
    proof: ReportProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<ReportPageQuery>,
) -> Result<Json<RunningLow>, AppError> {
    let cursor = query.cursor.as_deref();
    Ok(Json(
        running_low::running_low(&deps, &proof, query.store_id, cursor).await?,
    ))
}
