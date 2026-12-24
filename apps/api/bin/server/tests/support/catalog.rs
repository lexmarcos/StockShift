//! Catalog helpers: companies with members of each default role, and
//! products built through the real API.

use axum::Router;
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use super::client::{Reply, signup};
use super::team::{call, join, system_role};

/// Valid GTINs (check digit included), handy in bodies.
pub const EAN_A: &str = "4006381333931";
pub const EAN_B: &str = "7891234567895";
pub const EAN_C: &str = "73513537";
pub const UPC_A: &str = "036000291452";

/// A company: the owner's cookie plus one member per non-owner default role.
pub struct Shop {
    pub owner: String,
    pub manager: String,
    pub operator: String,
    pub seller: String,
}

/// `name` keeps emails unique across companies in one test.
pub async fn shop(app: &Router, name: &str) -> Shop {
    let owner = signup(app, &format!("owner@{name}.test"))
        .await
        .session_cookie();
    let member = |key: &'static str| {
        let owner = owner.clone();
        let email = format!("{key}@{name}.test");
        async move {
            let role = system_role(app, &owner, key).await;
            join(app, &owner, &email, &[&role]).await.1
        }
    };
    let manager = member("manager").await;
    let operator = member("stock_operator").await;
    let seller = member("seller").await;
    Shop {
        owner,
        manager,
        operator,
        seller,
    }
}

/// Just the owner, for tests that need no other member.
pub async fn owner_only(app: &Router, name: &str) -> String {
    signup(app, &format!("owner@{name}.test"))
        .await
        .session_cookie()
}

pub async fn post(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::POST, path, cookie, Some(body)).await
}

pub async fn patch(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::PATCH, path, cookie, Some(body)).await
}

pub async fn delete(app: &Router, cookie: &str, path: &str) -> Reply {
    call(app, Method::DELETE, path, cookie, None).await
}

/// POST with an empty JSON body (archive, suggested lists).
pub async fn act(app: &Router, cookie: &str, path: &str) -> Reply {
    post(app, cookie, path, json!({})).await
}

/// Asserts the status, showing the body on failure, and returns the JSON.
pub fn expect(reply: &Reply, status: StatusCode) -> Value {
    assert_eq!(reply.status, status, "{}", reply.body);
    if reply.body.is_empty() {
        return Value::Null;
    }
    reply.json()
}

pub fn id_of(value: &Value) -> String {
    value["id"].as_str().unwrap().to_owned()
}

/// A one-variant product (no label) priced at `cents`.
pub async fn simple_product(app: &Router, cookie: &str, name: &str, cents: i64) -> Value {
    let body = json!({ "name": name, "variants": [{ "sale_price_cents": cents }] });
    expect(
        &post(app, cookie, "/catalog/products", body).await,
        StatusCode::CREATED,
    )
}

/// A perfume with two sizes; the 100 ml one carries `EAN_A`.
pub async fn perfume(app: &Router, cookie: &str) -> Value {
    let body = json!({
        "name": "Kaiak Aventura",
        "description": "Amadeirado aromático",
        "tags": ["Amadeirado", " amadeirado ", "Fresco"],
        "variants": [
            { "label": "100 ml", "net_content": { "amount_tenths": 1000, "unit": "ml" }, "sale_price_cents": 15990, "barcodes": [EAN_A] },
            { "label": "50 ml", "sale_price_cents": 9990 }
        ]
    });
    expect(
        &post(app, cookie, "/catalog/products", body).await,
        StatusCode::CREATED,
    )
}

/// The variant of `product` labeled `label`.
pub fn variant<'a>(product: &'a Value, label: &str) -> &'a Value {
    let variants = product["variants"].as_array().unwrap();
    variants.iter().find(|v| v["label"] == label).unwrap()
}
