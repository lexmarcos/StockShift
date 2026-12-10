//! Fiado through the real API: fiado payment rows, customer payments,
//! accounts and the late list.

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use uuid::Uuid;

use super::catalog::{expect, post};
use super::client::Reply;
use super::sales::{pay, post_sale, sale_body};
use super::team::get;

/// A fiado payment row: `cents` in `count` installments from `first`.
pub fn fiado(cents: i64, count: i64, first: &str) -> Value {
    json!({ "method": "fiado", "amount_cents": cents,
            "installments": { "count": count, "first_due_on": first } })
}

/// Sells `codes` (159,90 each) to `customer`: `fiado_part` on fiado in
/// `count` installments from `first`, the rest by pix. Returns the sale.
pub async fn sell_on_fiado(
    app: &Router,
    cookie: &str,
    (store, codes): (&str, &[&str]),
    customer: &str,
    (fiado_part, count, first): (i64, i64, &str),
) -> Value {
    let total = 15990 * i64::try_from(codes.len()).unwrap();
    let mut payments = vec![fiado(fiado_part, count, first)];
    if total > fiado_part {
        payments.insert(0, pay("pix", total - fiado_part));
    }
    let mut body = sale_body(store, codes, Value::Array(payments));
    body.as_object_mut()
        .unwrap()
        .insert("customer_id".to_owned(), json!(customer));
    expect(&post_sale(app, cookie, body).await, StatusCode::CREATED)
}

pub fn payment_body(store: &str, method: &str, cents: i64) -> Value {
    json!({ "store_id": store, "idempotency_key": Uuid::now_v7(), "method": method,
            "amount_cents": cents, "note": "Pagou na feira" })
}

pub async fn pay_customer(app: &Router, cookie: &str, customer: &str, body: Value) -> Reply {
    post(
        app,
        cookie,
        &format!("/customers/{customer}/payments"),
        body,
    )
    .await
}

/// The customer pays `cents` by pix in `store`; returns the receipt.
pub async fn paid(
    app: &Router,
    cookie: &str,
    (customer, store): (&str, &str),
    cents: i64,
) -> Value {
    let body = payment_body(store, "pix", cents);
    expect(
        &pay_customer(app, cookie, customer, body).await,
        StatusCode::CREATED,
    )
}

pub async fn account(app: &Router, cookie: &str, customer: &str) -> Reply {
    get(app, &format!("/customers/{customer}/account"), cookie).await
}

pub async fn late_list(app: &Router, cookie: &str) -> Reply {
    get(app, "/receivables/late", cookie).await
}

/// (number, due_on, amount, paid, state) of each installment in `list`
/// (a sale's `fiado.installments`, or an account's `installment`s).
pub fn installment_rows(list: &Value) -> Vec<(i64, String, i64, i64, String)> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|item| item.get("installment").unwrap_or(item))
        .map(|i| {
            (
                i.get("number").unwrap().as_i64().unwrap(),
                i.get("due_on").unwrap().as_str().unwrap().to_owned(),
                i.get("amount_cents").unwrap().as_i64().unwrap(),
                i.get("paid_cents").unwrap().as_i64().unwrap(),
                i.get("state").unwrap().as_str().unwrap().to_owned(),
            )
        })
        .collect()
}

/// (installment number, amount) of a receipt's allocations.
pub fn allocation_rows(receipt: &Value) -> Vec<(i64, i64)> {
    receipt
        .get("allocations")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .map(|a| {
            (
                a.get("number").unwrap().as_i64().unwrap(),
                a.get("amount_cents").unwrap().as_i64().unwrap(),
            )
        })
        .collect()
}
