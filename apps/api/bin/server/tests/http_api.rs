//! End-to-end at the HTTP boundary: real router, real middleware, real Postgres.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use axum::body::{Body, to_bytes};
use axum::http::{Request, Response, StatusCode, header};
use serde_json::Value;
use sqlx::PgPool;
use stockshift_server::app::{PUBLIC_ROUTES, openapi_json};
use tower::ServiceExt;

mod support;

async fn get(pool: PgPool, path: &str) -> Response<Body> {
    let app = support::app(pool);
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

/// Every (method, path) in the OpenAPI contract, with `{params}` filled in.
fn contract_operations() -> Vec<(String, String, String)> {
    let spec: Value = serde_json::from_str(&openapi_json()).unwrap();
    let paths = spec.get("paths").and_then(Value::as_object).unwrap();
    let mut operations = Vec::new();
    for (path, item) in paths {
        for method in item.as_object().unwrap().keys() {
            let concrete = fill_path_params(path);
            operations.push((method.to_uppercase(), path.clone(), concrete));
        }
    }
    operations
}

fn fill_path_params(path: &str) -> String {
    path.split('/')
        .map(|segment| match segment.starts_with('{') {
            true => "00000000-0000-0000-0000-000000000000",
            false => segment,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn is_public(method: &str, path: &str) -> bool {
    PUBLIC_ROUTES
        .iter()
        .any(|(m, p)| *m == method && *p == path)
}

/// The anonymous-route guard: a new route that forgets an auth extractor
/// fails here, because without a session it answers something other than 401.
#[sqlx::test(migrations = "../../migrations")]
async fn every_non_public_route_rejects_anonymous_requests(pool: PgPool) {
    let app = support::app(pool);

    for (method, path, concrete) in contract_operations() {
        if is_public(&method, &path) {
            continue;
        }
        let request = Request::builder()
            .method(method.as_str())
            .uri(&concrete)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap();
        let status = app.clone().oneshot(request).await.unwrap().status();
        assert_eq!(
            status,
            StatusCode::UNAUTHORIZED,
            "{method} {path} is reachable without a session"
        );
    }
}

#[test]
fn public_route_list_has_no_stale_entries() {
    let operations = contract_operations();
    for (method, path) in PUBLIC_ROUTES {
        let exists = operations.iter().any(|(m, p, _)| m == method && p == path);
        assert!(
            exists,
            "PUBLIC_ROUTES lists {method} {path}, which is not in openapi.json"
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn cross_origin_writes_are_rejected_by_the_server(pool: PgPool) {
    let app = support::app(pool);
    let request = Request::post("/health/live")
        .header(header::ORIGIN, "https://evil.test")
        .body(Body::empty())
        .unwrap();

    let status = app.oneshot(request).await.unwrap().status();

    assert_eq!(status, StatusCode::FORBIDDEN);
}

/// A query-string struct derived with `IntoParams` defaults to path
/// parameters; without `#[into_params(parameter_in = Query)]` the contract
/// tells the web app to put `cursor` in the path (found on /stock/overview).
#[test]
fn every_path_parameter_is_in_its_path() {
    let spec: Value = serde_json::from_str(&openapi_json()).unwrap();
    let paths = spec.get("paths").and_then(Value::as_object).unwrap();
    for (path, item) in paths {
        for (method, operation) in item.as_object().unwrap() {
            let parameters = operation.get("parameters").and_then(Value::as_array);
            for parameter in parameters.into_iter().flatten() {
                let name = parameter.get("name").and_then(Value::as_str).unwrap();
                let inside = parameter.get("in").and_then(Value::as_str) == Some("path");
                assert!(
                    !inside || path.contains(&format!("{{{name}}}")),
                    "{method} {path}: `{name}` is declared a path parameter"
                );
            }
        }
    }
}
