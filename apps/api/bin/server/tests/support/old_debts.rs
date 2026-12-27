//! Old debts through the real API: what a customer owed on a paper card.

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use uuid::Uuid;

use super::catalog::{expect, post};
use super::client::Reply;

/// A card of 50,00: 10,00 before the first line, 65,00 bought, 25,00 paid,
/// true on December 5, 2026.
pub fn card(store: &str) -> Value {
    json!({
        "store_id": store,
        "idempotency_key": Uuid::now_v7(),
        "opening_cents": 1000,
        "amount_cents": 5000,
        "as_of": "2026-12-05",
        "note": "Cartão azul",
        "lines": [
            { "kind": "purchase", "amount_cents": 6500, "happened_on": "2026-03-10",
              "description": "Kaiak 100 ml" },
            { "kind": "payment", "amount_cents": 2500, "happened_on": null, "description": null },
        ],
    })
}

/// `cents` owed as of December 5, 2026, no lines, due on `due_on`.
pub fn owed(store: &str, cents: i64, due_on: Option<&str>) -> Value {
    json!({ "store_id": store, "idempotency_key": Uuid::now_v7(), "opening_cents": cents,
            "amount_cents": cents, "as_of": "2026-12-05", "due_on": due_on, "lines": [] })
}

pub async fn post_old_debt(app: &Router, cookie: &str, customer: &str, body: Value) -> Reply {
    let path = format!("/customers/{customer}/old-debts");
    post(app, cookie, &path, body).await
}

pub async fn recorded(app: &Router, cookie: &str, customer: &str, body: Value) -> Value {
    let reply = post_old_debt(app, cookie, customer, body).await;
    expect(&reply, StatusCode::CREATED)
}

pub async fn void_old_debt(
    app: &Router,
    cookie: &str,
    (customer, debt): (&str, &str),
    reason: Option<&str>,
) -> Reply {
    let path = format!("/customers/{customer}/old-debts/{debt}/void");
    post(app, cookie, &path, json!({ "reason": reason })).await
}
