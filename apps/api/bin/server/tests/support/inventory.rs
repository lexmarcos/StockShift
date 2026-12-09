//! Inventory helpers: a company with two stores and members, entries and
//! write-offs through the real API, and the named fakes the inventory
//! ports take in tests (clock, unit codes).

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Method, StatusCode};
use inventory::{CodeSourceError, UnitCodeSource};
use inventory_domain::UnitCode;
use kernel::FixedClock;
use platform::client_ip::ClientIpSource;
use serde_json::{Value, json};
use sqlx::PgPool;
use stockshift_server::app::{AppState, router};
use time::{Date, Month, OffsetDateTime};
use uuid::Uuid;

use super::catalog::{Shop, expect, id_of, post, shop, simple_product};
use super::client::Reply;
use super::team::{call, get, my_id};

/// A shop with two stores: the stock operator works in both, the seller
/// only in Natal; the manager in neither (they manage, the owner sees all).
pub struct Stores {
    pub shop: Shop,
    pub natal: String,
    pub jandu: String,
    pub seller_id: String,
    pub operator_id: String,
}

pub async fn stores(app: &Router, name: &str) -> Stores {
    let shop = shop(app, name).await;
    let natal = create_store(app, &shop.owner, "Natal").await;
    let jandu = create_store(app, &shop.owner, "Janduís").await;
    let seller_id = my_id(app, &shop.seller).await;
    let operator_id = my_id(app, &shop.operator).await;
    set_members(app, &shop.owner, &natal, &[&operator_id, &seller_id]).await;
    set_members(app, &shop.owner, &jandu, &[&operator_id]).await;
    Stores {
        shop,
        natal,
        jandu,
        seller_id,
        operator_id,
    }
}

pub async fn create_store(app: &Router, cookie: &str, name: &str) -> String {
    id_of(&expect(
        &post(app, cookie, "/stores", json!({ "name": name })).await,
        StatusCode::CREATED,
    ))
}

pub async fn put(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::PUT, path, cookie, Some(body)).await
}

pub async fn set_members(app: &Router, cookie: &str, store: &str, users: &[&str]) -> Value {
    let reply = put(
        app,
        cookie,
        &format!("/stores/{store}/members"),
        json!({ "user_ids": users }),
    )
    .await;
    expect(&reply, StatusCode::OK)
}

/// A one-variant product; returns its variant id.
pub async fn product_variant(app: &Router, cookie: &str, name: &str, cents: i64) -> String {
    let product = simple_product(app, cookie, name, cents).await;
    let id = product.pointer("/variants/0/id").and_then(Value::as_str);
    id.unwrap().to_owned()
}

/// An entry body with one line of `quantity` units.
pub fn entry_body(store: &str, variant: &str, quantity: i64, expires_on: Option<&str>) -> Value {
    json!({
        "store_id": store,
        "idempotency_key": Uuid::now_v7(),
        "note": "Pedido Natura 123",
        "items": [{ "variant_id": variant, "lot_code": "L1", "expires_on": expires_on,
                    "quantity": quantity, "unit_cost_cents": 4990 }],
    })
}

pub async fn post_entry(app: &Router, cookie: &str, body: Value) -> Reply {
    post(app, cookie, "/stock/entries", body).await
}

/// Receives `quantity` units and returns their codes.
pub async fn receive(
    app: &Router,
    cookie: &str,
    store: &str,
    variant: &str,
    quantity: i64,
) -> Vec<String> {
    let entry = expect(
        &post_entry(app, cookie, entry_body(store, variant, quantity, None)).await,
        StatusCode::CREATED,
    );
    codes_of(&entry)
}

pub fn codes_of(entry: &Value) -> Vec<String> {
    let items = entry["items"].as_array().unwrap();
    let codes = items
        .iter()
        .flat_map(|item| item["unit_codes"].as_array().unwrap().iter());
    codes
        .map(|code| code.as_str().unwrap().to_owned())
        .collect()
}

pub fn write_off_body(store: &str, codes: &[&str], reason: &str) -> Value {
    json!({ "idempotency_key": Uuid::now_v7(), "store_id": store, "unit_codes": codes, "reason": reason })
}

pub async fn write_off(app: &Router, cookie: &str, body: Value) -> Reply {
    post(app, cookie, "/stock/write-offs", body).await
}

pub async fn unit(app: &Router, cookie: &str, code: &str) -> Reply {
    get(app, &format!("/stock/units/{code}"), cookie).await
}

/// The full router after `configure` swapped some of the state's ports.
pub fn app_with(pool: PgPool, configure: impl FnOnce(&mut AppState)) -> Router {
    let mut state = super::test_state(pool, ClientIpSource::Peer);
    configure(&mut state);
    router(state).layer(MockConnectInfo(SocketAddr::from((
        super::CLIENT_IP,
        40_000,
    ))))
}

/// The router with the inventory's clock fixed at `at`.
pub fn app_at(pool: PgPool, at: OffsetDateTime) -> Router {
    app_with(pool, |state| {
        state.inventory.clock = Arc::new(FixedClock(at))
    })
}

/// `(year, month, day)` at `hh:mm:ss` UTC.
pub fn utc(year: i32, month: Month, day: u8, (h, m, s): (u8, u8, u8)) -> OffsetDateTime {
    let date = Date::from_calendar_date(year, month, day).unwrap();
    date.with_hms(h, m, s).unwrap().assume_utc()
}

/// Named fake for the code source: hands out the scripted codes first, in
/// order, then fresh random ones (so a test can force a collision).
pub struct ScriptedUnitCodes {
    script: Mutex<Vec<UnitCode>>,
}

impl ScriptedUnitCodes {
    pub fn new(codes: &[&str]) -> Self {
        let mut script: Vec<UnitCode> = codes.iter().map(|c| UnitCode::parse(c).unwrap()).collect();
        script.reverse();
        Self {
            script: Mutex::new(script),
        }
    }
}

impl UnitCodeSource for ScriptedUnitCodes {
    fn next_code(&self) -> Result<UnitCode, CodeSourceError> {
        if let Some(code) = self.script.lock().unwrap().pop() {
            return Ok(code);
        }
        inventory::OsUnitCodes.next_code()
    }
}
