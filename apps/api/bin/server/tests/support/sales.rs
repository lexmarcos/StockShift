//! Sales and customers through the real API: a shop whose manager and
//! seller work in Natal, sale bodies, and the lock-wait helpers the race
//! tests share (one transaction held open as the app role, the requests
//! seen waiting in pg_stat_activity, never guessed with sleeps).

use std::time::Duration;

use axum::Router;
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use super::catalog::{expect, id_of, post};
use super::client::Reply;
use super::inventory::{product_variant, receive, set_members};
use super::moves::{Sides, sides};
use super::team::{call, get, my_id};

/// `sides` (Natal: operator, seller, natal_op; Janduís: operator, jandu_op)
/// with the manager in Natal too, and a product priced 159,90 with units.
pub struct Shop {
    pub x: Sides,
    pub variant: String,
    /// In stock in Natal (cost 49,90 each).
    pub natal_codes: Vec<String>,
}

pub async fn sales_shop(app: &Router, name: &str, units: i64) -> Shop {
    let x = sides(app, name).await;
    let manager_id = my_id(app, &x.s.shop.manager).await;
    let natal_op_id = my_id(app, &x.natal_op).await;
    let natal = [
        x.s.operator_id.as_str(),
        x.s.seller_id.as_str(),
        &natal_op_id,
        &manager_id,
    ];
    set_members(app, &x.s.shop.owner, &x.s.natal, &natal).await;
    let variant = product_variant(app, &x.s.shop.owner, "Kaiak", 15990).await;
    let natal_codes = receive(app, &x.s.shop.operator, &x.s.natal, &variant, units).await;
    Shop {
        x,
        variant,
        natal_codes,
    }
}

/// One payment row.
pub fn pay(method: &str, cents: i64) -> Value {
    json!({ "method": method, "amount_cents": cents })
}

/// A credit card payment in `installments` on another card machine.
pub fn pay_credit(cents: i64, installments: i64) -> Value {
    json!({ "method": "credit_card", "amount_cents": cents, "card_installments": installments })
}

pub fn sale_body(store: &str, codes: &[&str], payments: Value) -> Value {
    json!({ "store_id": store, "idempotency_key": Uuid::now_v7(), "unit_codes": codes,
            "payments": payments, "note": "Cliente do bairro" })
}

pub async fn post_sale(app: &Router, cookie: &str, body: Value) -> Reply {
    post(app, cookie, "/sales", body).await
}

/// Sells `codes` at the catalog price (159,90 each), paid by pix; returns the sale.
pub async fn sell(app: &Router, cookie: &str, store: &str, codes: &[&str]) -> Value {
    let total = 15990 * i64::try_from(codes.len()).unwrap();
    let body = sale_body(store, codes, json!([pay("pix", total)]));
    expect(&post_sale(app, cookie, body).await, StatusCode::CREATED)
}

pub async fn cancel(app: &Router, cookie: &str, sale: &str, refunds: Value) -> Reply {
    let body = json!({ "refunds": refunds, "reason": "Cliente desistiu" });
    post(app, cookie, &format!("/sales/{sale}/cancel"), body).await
}

pub async fn show_sale(app: &Router, cookie: &str, sale: &str) -> Reply {
    get(app, &format!("/sales/{sale}"), cookie).await
}

pub async fn scan_for_sale(app: &Router, cookie: &str, store: &str, code: &str) -> Reply {
    get(
        app,
        &format!("/sales/units/{code}?store_id={store}"),
        cookie,
    )
    .await
}

pub async fn new_customer(app: &Router, cookie: &str, name: &str, phone: Option<&str>) -> Reply {
    post(
        app,
        cookie,
        "/customers",
        json!({ "name": name, "phone": phone }),
    )
    .await
}

pub async fn customer_id(app: &Router, cookie: &str, name: &str) -> String {
    id_of(&expect(
        &new_customer(app, cookie, name, None).await,
        StatusCode::CREATED,
    ))
}

pub async fn patch_customer(app: &Router, cookie: &str, id: &str, body: Value) -> Reply {
    call(
        app,
        Method::PATCH,
        &format!("/customers/{id}"),
        cookie,
        Some(body),
    )
    .await
}

/// A transaction as the API opens it for the user behind `cookie`.
pub async fn as_api(pool: &PgPool, app: &Router, cookie: &str) -> Transaction<'static, Postgres> {
    let me = expect(&get(app, "/auth/me", cookie).await, StatusCode::OK);
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(text(&me, "/tenant_id"))
    .bind(text(&me, "/user_id"))
    .execute(&mut *tx)
    .await
    .unwrap();
    tx
}

pub async fn exec(tx: &mut Transaction<'static, Postgres>, sql: String) {
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .execute(&mut **tx)
        .await
        .unwrap();
}

async fn waiting(pool: &PgPool) -> i64 {
    let (n,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    n
}

/// Returns once at least `n` sessions wait on a lock.
pub async fn until_waiting(pool: &PgPool, n: i64) {
    let condition = async {
        while waiting(pool).await < n {
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), condition)
        .await
        .unwrap();
}

/// (status, kind of the last movement) of a unit, as `cookie` sees it.
pub async fn unit_state(app: &Router, cookie: &str, code: &str) -> (String, String) {
    let unit = expect(
        &get(app, &format!("/stock/units/{code}"), cookie).await,
        StatusCode::OK,
    );
    let kinds = unit.pointer("/history").and_then(Value::as_array).unwrap();
    let last = text(kinds.last().unwrap(), "/kind");
    (text(&unit, "/status"), last)
}

/// The string at `pointer`.
fn text(json: &Value, pointer: &str) -> String {
    json.pointer(pointer)
        .and_then(Value::as_str)
        .unwrap()
        .to_owned()
}
