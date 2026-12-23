use std::sync::Arc;

use axum::extract::FromRef;
use axum::http::Request;
use axum::{Router, middleware};
use catalog::{CatalogDeps, PhotoStorage};
use identity::IdentityDeps;
use inventory::{InventoryDeps, OsUnitCodes};
use kernel::SystemClock;
use platform::auth::cookie::SessionCookie;
use platform::auth::password::PasswordHasher;
use platform::auth::store::AuthStore;
use platform::client_ip::ClientIpSource;
use platform::db::Database;
use platform::http::{AllowedOrigins, reject_cross_origin_writes};
use sales::{PaymentLinkAccount, SalesDeps};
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
    pub identity: IdentityDeps,
    /// Public fields: tests swap the photo storage or the photo reader.
    pub catalog: CatalogDeps,
    /// Public fields: tests swap the clock (expiry) or the code source.
    pub inventory: InventoryDeps,
    /// Charging by InfinitePay link; tests set a fake gateway.
    pub payment_links: Option<PaymentLinkAccount>,
    pub http: HttpSecurity,
}

/// Request-level security settings, from `Config`.
#[derive(Debug, Clone)]
pub struct HttpSecurity {
    pub session_cookie: SessionCookie,
    pub allowed_origins: AllowedOrigins,
    pub client_ip: ClientIpSource,
}

impl AppState {
    pub fn new(
        db: Database,
        hasher: PasswordHasher,
        http: HttpSecurity,
        photos: Arc<dyn PhotoStorage>,
    ) -> Self {
        let identity = IdentityDeps {
            store: AuthStore::new(db.clone()),
            hasher,
            db: db.clone(),
            clock: Arc::new(SystemClock),
        };
        // No reader until `serve` configures one (OPENAI_API_KEY or
        // OPENROUTER_API_KEY): readings answer 503. Tests set a fake on
        // `state.catalog.photo_reader`.
        let catalog = CatalogDeps {
            db: db.clone(),
            photos,
            photo_reader: None,
        };
        let inventory = InventoryDeps {
            db: db.clone(),
            clock: Arc::new(SystemClock),
            codes: Arc::new(OsUnitCodes),
        };
        // Like the photo reader: none until `serve` configures one.
        Self {
            db,
            identity,
            catalog,
            inventory,
            payment_links: None,
            http,
        }
    }
}

impl FromRef<AppState> for IdentityDeps {
    fn from_ref(state: &AppState) -> Self {
        state.identity.clone()
    }
}

impl FromRef<AppState> for CatalogDeps {
    fn from_ref(state: &AppState) -> Self {
        state.catalog.clone()
    }
}

impl FromRef<AppState> for InventoryDeps {
    fn from_ref(state: &AppState) -> Self {
        state.inventory.clone()
    }
}

/// Built from the inventory's deps, so sales and inventory share one clock:
/// a test that pins `state.inventory.clock` pins the sale's date too.
impl FromRef<AppState> for SalesDeps {
    fn from_ref(state: &AppState) -> Self {
        SalesDeps {
            db: state.inventory.db.clone(),
            clock: state.inventory.clock.clone(),
            payment_links: state.payment_links.clone(),
        }
    }
}

impl FromRef<AppState> for AuthStore {
    fn from_ref(state: &AppState) -> Self {
        state.identity.store.clone()
    }
}

impl FromRef<AppState> for SessionCookie {
    fn from_ref(state: &AppState) -> Self {
        state.http.session_cookie
    }
}

impl FromRef<AppState> for ClientIpSource {
    fn from_ref(state: &AppState) -> Self {
        state.http.client_ip
    }
}

/// Routes reachable without a session. Every other route must answer 401 to
/// an anonymous request — `bin/server/tests/http_api.rs` checks each one.
pub const PUBLIC_ROUTES: &[(&str, &str)] = &[
    ("GET", "/health/live"),
    ("GET", "/health/ready"),
    ("POST", "/auth/signup"),
    ("POST", "/auth/login"),
    // InfinitePay's return, from a browser that may have no session.
    ("POST", "/card-charge-returns"),
];

#[derive(OpenApi)]
#[openapi(info(title = "StockShift API", version = "0.1.0"))]
struct ApiDoc;

/// Every route is registered here, through `OpenApiRouter`, so a route can't
/// exist without appearing in `openapi.json`.
fn api_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(health::live))
        .routes(routes!(health::ready))
        .merge(identity::http::router())
        .merge(catalog::http::router())
        .merge(inventory::http::router())
        .merge(sales::http::router())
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
    let origins = state.http.allowed_origins.clone();
    router
        .layer(middleware::from_fn_with_state(
            origins,
            reject_cross_origin_writes,
        ))
        .layer(layers)
        .with_state(state)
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
    // tenant_id/user_id start empty; the auth extractor fills them in.
    tracing::info_span!(
        "http",
        method = %request.method(),
        uri = %request.uri(),
        request_id,
        tenant_id = tracing::field::Empty,
        user_id = tracing::field::Empty,
    )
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
