//! Reports through the real API, and what their datasets need that the
//! other helpers fix: a brand, a cost, an expiry, a day.

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

use super::catalog::{expect, id_of, post};
use super::inventory::{codes_of, entry_body, post_entry};
use super::sales::{pay, post_sale, sale_body};
use super::team::get;

/// Every report, over `from`..`to` where it takes a period.
pub fn every_report(from: &str, to: &str) -> [String; 8] {
    let period = format!("from={from}&to={to}");
    [
        "/reports/month?".to_owned(),
        format!("/reports/sales-by-brand?{period}"),
        format!("/reports/sales-by-product?{period}"),
        "/reports/fiado?".to_owned(),
        "/reports/running-low?".to_owned(),
        "/reports/expiring?".to_owned(),
        "/reports/stock-value?".to_owned(),
        format!("/reports/losses?{period}"),
    ]
}

/// `GET path`, which must answer 200.
pub async fn report(app: &Router, cookie: &str, path: &str) -> Value {
    expect(&get(app, path, cookie).await, StatusCode::OK)
}

/// A field per item of a list: `column(&report, "/items", "/sold/units")`.
pub fn column(json: &Value, list: &str, field: &str) -> Vec<Value> {
    let items = json.pointer(list).and_then(Value::as_array).unwrap();
    items
        .iter()
        .map(|item| item.pointer(field).unwrap().clone())
        .collect()
}

/// A one-variant product of `brand` (made on the spot); returns the variant.
pub async fn branded(app: &Router, cookie: &str, name: &str, cents: i64, brand: &str) -> String {
    let brand = post(app, cookie, "/catalog/brands", json!({ "name": brand })).await;
    let brand = id_of(&expect(&brand, StatusCode::CREATED));
    let body =
        json!({ "name": name, "brand_id": brand, "variants": [{ "sale_price_cents": cents }] });
    let product = post(app, cookie, "/catalog/products", body).await;
    let product = expect(&product, StatusCode::CREATED);
    let id = product.pointer("/variants/0/id").and_then(Value::as_str);
    id.unwrap().to_owned()
}

/// Receives `quantity` units costing `cost` each; returns their codes.
pub async fn receive_at(
    app: &Router,
    cookie: &str,
    (store, variant): (&str, &str),
    (quantity, cost): (i64, i64),
    expires_on: Option<&str>,
) -> Vec<String> {
    let mut body = entry_body(store, variant, quantity, expires_on);
    *body.pointer_mut("/items/0/unit_cost_cents").unwrap() = json!(cost);
    codes_of(&expect(
        &post_entry(app, cookie, body).await,
        StatusCode::CREATED,
    ))
}

/// Sells `codes` for `total` cents by pix, made on `day`; returns its id.
pub async fn sell_on(
    app: &Router,
    cookie: &str,
    (store, codes): (&str, &[&str]),
    total: i64,
    day: &str,
) -> String {
    let mut body = sale_body(store, codes, json!([pay("pix", total)]));
    let fields = body.as_object_mut().unwrap();
    fields.insert("sold_on".to_owned(), json!(day));
    id_of(&expect(
        &post_sale(app, cookie, body).await,
        StatusCode::CREATED,
    ))
}

/// Runs `sql` as the superuser with the triggers off: to move an instant the
/// database stamps itself (`cancelled_at`), which no request can choose.
pub async fn rewrite(pool: &PgPool, sql: String) {
    let mut tx = pool.begin().await.unwrap();
    for statement in [
        "SET LOCAL session_replication_role = replica".to_owned(),
        sql,
    ] {
        sqlx::query(sqlx::AssertSqlSafe(statement))
            .execute(&mut *tx)
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();
}

pub async fn cancelled_at(pool: &PgPool, sale: &str, at: &str) {
    rewrite(
        pool,
        format!("UPDATE sales SET cancelled_at = '{at}' WHERE id = '{sale}'"),
    )
    .await;
}
