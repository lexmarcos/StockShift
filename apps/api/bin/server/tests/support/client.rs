//! HTTP helpers shared by the test binaries: send a request through the
//! router and read back status, headers and body.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;

pub const PASSWORD: &str = "correct horse battery";

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: String,
}

impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }

    /// `stockshift_session=<token>` from Set-Cookie, ready for a Cookie header.
    pub fn session_cookie(&self) -> String {
        let set_cookie = self
            .headers
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap();
        set_cookie.split(';').next().unwrap().to_owned()
    }
}

pub async fn send(app: &Router, request: Request<Body>) -> Reply {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let body = String::from_utf8_lossy(&bytes).into_owned();
    Reply {
        status,
        headers,
        body,
    }
}

/// A browser-like write: JSON content type and our web origin.
pub fn post(path: &str) -> axum::http::request::Builder {
    Request::post(path)
        .header(header::ORIGIN, super::WEB_ORIGIN)
        .header(header::CONTENT_TYPE, "application/json")
}

pub async fn post_json(app: &Router, path: &str, body: Value) -> Reply {
    let request = post(path).body(Body::from(body.to_string())).unwrap();
    send(app, request).await
}

pub async fn signup(app: &Router, email: &str) -> Reply {
    let body = json!({
        "company_name": "  Acme Perfumes ",
        "display_name": "Ana",
        "email": email,
        "password": PASSWORD,
    });
    post_json(app, "/auth/signup", body).await
}

pub async fn login(app: &Router, email: &str, password: &str) -> Reply {
    post_json(
        app,
        "/auth/login",
        json!({ "email": email, "password": password }),
    )
    .await
}

pub async fn me(app: &Router, cookie: &str) -> Reply {
    let request = Request::get("/auth/me")
        .header(header::COOKIE, cookie)
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}
