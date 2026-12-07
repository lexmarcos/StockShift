//! Builds companies with several members through the real management API:
//! the owner creates a user, who logs in with the temporary password and
//! replaces it, exactly as in production.

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use serde_json::{Value, json};

use super::client::{PASSWORD, Reply, login, post, send};

/// Any request with the session `cookie`; `body` makes it a JSON write.
pub async fn call(
    app: &Router,
    method: Method,
    path: &str,
    cookie: &str,
    body: Option<Value>,
) -> Reply {
    let builder = match body {
        Some(_) => post(path).method(method),
        None => Request::builder().method(method).uri(path),
    };
    let body = body.map_or_else(Body::empty, |json| Body::from(json.to_string()));
    let request = builder.header(header::COOKIE, cookie).body(body).unwrap();
    send(app, request).await
}

pub async fn get(app: &Router, path: &str, cookie: &str) -> Reply {
    call(app, Method::GET, path, cookie, None).await
}

/// Id of the default role `system_key` ("owner", "manager", …) in the
/// caller's company.
pub async fn system_role(app: &Router, cookie: &str, system_key: &str) -> String {
    let roles = get(app, "/roles", cookie).await;
    assert_eq!(roles.status, StatusCode::OK, "{}", roles.body);
    let list = roles.json();
    let role = list
        .as_array()
        .unwrap()
        .iter()
        .find(|role| role["system_key"] == system_key)
        .unwrap();
    role["id"].as_str().unwrap().to_owned()
}

/// `POST /users` as `cookie`.
pub async fn create_user(app: &Router, cookie: &str, email: &str, role_ids: &[&str]) -> Reply {
    let body = json!({ "email": email, "display_name": "Member", "role_ids": role_ids });
    call(app, Method::POST, "/users", cookie, Some(body)).await
}

/// A member who finished onboarding: created by `manager_cookie` with
/// `role_ids`, logged in with the temporary password and replaced it with
/// `PASSWORD`. Returns (user id, session cookie).
pub async fn join(
    app: &Router,
    manager_cookie: &str,
    email: &str,
    role_ids: &[&str],
) -> (String, String) {
    let created = create_user(app, manager_cookie, email, role_ids).await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    let created = created.json();
    let temporary = created
        .pointer("/temporary_password")
        .and_then(Value::as_str)
        .unwrap();
    let cookie = login(app, email, temporary).await.session_cookie();
    let change = json!({ "current_password": temporary, "new_password": PASSWORD });
    let changed = call(app, Method::POST, "/auth/password", &cookie, Some(change)).await;
    assert_eq!(changed.status, StatusCode::NO_CONTENT, "{}", changed.body);
    let id = created.pointer("/user/id").and_then(Value::as_str);
    (id.unwrap().to_owned(), cookie)
}

/// The caller's own user id, from `/auth/me`.
pub async fn my_id(app: &Router, cookie: &str) -> String {
    let me = get(app, "/auth/me", cookie).await;
    me.json()
        .pointer("/user_id")
        .and_then(Value::as_str)
        .unwrap()
        .to_owned()
}
