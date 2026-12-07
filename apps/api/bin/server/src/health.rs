use axum::extract::State;
use platform::http::AppError;
use platform::http::Json;
use serde::Serialize;

use crate::app::AppState;

#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct HealthStatus {
    pub status: &'static str,
}

/// Process is up. Never touches dependencies, so orchestrators don't restart on a DB blip.
#[utoipa::path(get, path = "/health/live", tag = "health",
    responses((status = 200, body = HealthStatus)))]
pub async fn live() -> Json<HealthStatus> {
    Json(HealthStatus { status: "ok" })
}

/// Ready to serve traffic: the database answers.
#[utoipa::path(get, path = "/health/ready", tag = "health",
    responses((status = 200, body = HealthStatus), (status = 500, body = platform::http::ProblemDetails)))]
pub async fn ready(State(state): State<AppState>) -> Result<Json<HealthStatus>, AppError> {
    state
        .db
        .ping()
        .await
        .map_err(|error| AppError::Internal(error.to_string()))?;
    Ok(Json(HealthStatus { status: "ok" }))
}
