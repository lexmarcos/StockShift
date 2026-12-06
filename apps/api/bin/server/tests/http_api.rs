//! End-to-end at the HTTP boundary: real router, real middleware, real Postgres.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use axum::body::{Body, to_bytes};
use axum::http::{Request, Response, StatusCode, header};
use platform::db::Database;
use serde_json::Value;
use sqlx::PgPool;
use stockshift_server::app::{AppState, router};
use tower::ServiceExt;

async fn get(pool: PgPool, path: &str) -> Response<Body> {
    let app = router(AppState {
        db: Database::from_pool(pool),
    });
    let request = Request::get(path).body(Body::empty()).unwrap();
    app.oneshot(request).await.unwrap()
}

async fn json_body(response: Response<Body>) -> Value {
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn live_answers_ok(pool: PgPool) {
    let response = get(pool, "/health/live").await;

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await,
        serde_json::json!({ "status": "ok" })
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn ready_answers_ok_when_database_is_up(pool: PgPool) {
    let response = get(pool, "/health/ready").await;

    assert_eq!(response.status(), StatusCode::OK);
}

#[sqlx::test(migrations = "../../migrations")]
async fn ready_returns_problem_json_when_database_is_down(pool: PgPool) {
    pool.close().await;

    let response = get(pool, "/health/ready").await;

    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .unwrap()
        .clone();
    assert_eq!(content_type, "application/problem+json");
    let body = json_body(response).await;
    assert_eq!(
        body["detail"], "unexpected error",
        "internal cause must not leak: {body}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn every_response_carries_a_request_id(pool: PgPool) {
    let response = get(pool, "/health/live").await;

    assert!(response.headers().contains_key("x-request-id"));
}

#[sqlx::test(migrations = "../../migrations")]
async fn unknown_route_is_404(pool: PgPool) {
    let response = get(pool, "/does-not-exist").await;

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}
