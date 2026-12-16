//! Card charges through the real API: creating and deciding them, the
//! public return as a browser with no session sends it, and sale bodies
//! paid with them.

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use uuid::Uuid;

use super::catalog::{expect, id_of, post};
use super::client::{Reply, post_json};
use super::team::{call, get};

pub const NSU: &str = "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a";

/// A credit card charge body of `cents` in 1 installment.
pub fn charge_body(store: &str, cents: i64) -> Value {
    json!({ "store_id": store, "idempotency_key": Uuid::now_v7(), "method": "credit_card",
            "amount_cents": cents, "installments": 1 })
}

pub async fn post_charge(app: &Router, cookie: &str, body: Value) -> Reply {
    post(app, cookie, "/card-charges", body).await
}

pub async fn new_charge(app: &Router, cookie: &str, store: &str, cents: i64) -> Value {
    let reply = post_charge(app, cookie, charge_body(store, cents)).await;
    expect(&reply, StatusCode::CREATED)
}

/// `decision`: approve, decline or refund.
pub async fn decide(app: &Router, cookie: &str, id: &str, decision: &str) -> Reply {
    let path = format!("/card-charges/{id}/{decision}");
    call(app, axum::http::Method::POST, &path, cookie, None).await
}

/// An approved charge of `cents`; its id.
pub async fn approved_charge(app: &Router, cookie: &str, store: &str, cents: i64) -> String {
    let id = id_of(&new_charge(app, cookie, store, cents).await);
    expect(&decide(app, cookie, &id, "approve").await, StatusCode::OK);
    id
}

pub async fn show_charge(app: &Router, cookie: &str, id: &str) -> Reply {
    get(app, &format!("/card-charges/{id}"), cookie).await
}

pub async fn unused(app: &Router, cookie: &str, store: &str, more: &str) -> Reply {
    let path = format!("/card-charges?store_id={store}&unused=true{more}");
    get(app, &path, cookie).await
}

pub fn return_body(order_ref: &str) -> Value {
    json!({ "order_ref": order_ref, "nsu": NSU, "aut": "QDSLRR", "card_brand": "visa" })
}

/// As Safari sends it: our origin, no cookie.
pub async fn send_return(app: &Router, body: Value) -> Reply {
    post_json(app, "/card-charge-returns", body).await
}

/// A credit card payment row made with `charge`.
pub fn pay_with(charge: &str, cents: i64) -> Value {
    json!({ "method": "credit_card", "amount_cents": cents, "charge_id": charge })
}
