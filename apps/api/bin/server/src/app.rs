use axum::Router;
use axum::http::Request;
use platform::db::Database;
use tower::ServiceBuilder;
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::trace::{DefaultOnResponse, TraceLayer};
use utoipa::OpenApi;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::health;

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: Database,
}

#[derive(OpenApi)]
#[openapi(info(title = "StockShift API", version = "0.1.0"))]
struct ApiDoc;

/// Every route is registered here, through `OpenApiRouter`, so a route can't
/// exist without appearing in `openapi.json`.
fn api_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(health::live))
        .routes(routes!(health::ready))
}

pub fn router(state: AppState) -> Router {
    let (router, _) = api_router().split_for_parts();
    // Order matters: the id is set before the trace span reads it.
    let layers = ServiceBuilder::new()
        .layer(SetRequestIdLayer::x_request_id(MakeRequestUuid))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(request_span)
                // INFO so every request leaves one log line with status + latency.
                .on_response(DefaultOnResponse::new().level(tracing::Level::INFO)),
        )
        .layer(PropagateRequestIdLayer::x_request_id());
    router.layer(layers).with_state(state)
}

pub fn openapi_json() -> String {
    let (_, spec) = api_router().split_for_parts();
    spec.to_pretty_json().unwrap_or_default() + "\n"
}

fn request_span<B>(request: &Request<B>) -> tracing::Span {
    let request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("unknown");
    tracing::info_span!("http", method = %request.method(), uri = %request.uri(), request_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Contract guard: the committed openapi.json must match the code.
    #[test]
    fn committed_openapi_json_is_up_to_date() {
        let committed = include_str!("../../../openapi.json");
        assert!(
            committed == openapi_json(),
            "openapi.json is stale: run `cargo run -p stockshift-server -- openapi > openapi.json`"
        );
    }
}
