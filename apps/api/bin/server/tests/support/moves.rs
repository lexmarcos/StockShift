//! Transfers and counts through the real API, with one stock operator per
//! store: the scope rules only bite with single-side actors (the shop's
//! operator and owner reach both stores).

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use uuid::Uuid;

use super::catalog::{expect, id_of, post};
use super::client::Reply;
use super::inventory::{Stores, set_members, stores};
use super::team::{get, join, system_role};

/// Two stores, plus an operator who works only in Natal and one who works
/// only in Janduís.
pub struct Sides {
    pub s: Stores,
    pub natal_op: String,
    pub jandu_op: String,
}

pub async fn sides(app: &Router, name: &str) -> Sides {
    let s = stores(app, name).await;
    let role = system_role(app, &s.shop.owner, "stock_operator").await;
    let (natal_id, natal_op) =
        join(app, &s.shop.owner, &format!("natal@{name}.test"), &[&role]).await;
    let (jandu_id, jandu_op) =
        join(app, &s.shop.owner, &format!("jandu@{name}.test"), &[&role]).await;
    let natal_members = [s.operator_id.as_str(), s.seller_id.as_str(), &natal_id];
    set_members(app, &s.shop.owner, &s.natal, &natal_members).await;
    set_members(app, &s.shop.owner, &s.jandu, &[&s.operator_id, &jandu_id]).await;
    Sides {
        s,
        natal_op,
        jandu_op,
    }
}

pub fn transfer_body(from: &str, to: &str, codes: &[&str]) -> Value {
    json!({ "idempotency_key": Uuid::now_v7(), "from_store_id": from, "to_store_id": to,
            "unit_codes": codes, "note": "Reposição" })
}

pub async fn send_transfer(app: &Router, cookie: &str, body: Value) -> Reply {
    post(app, cookie, "/stock/transfers", body).await
}

/// Sends `codes` and returns the transfer's id.
pub async fn transfer(
    app: &Router,
    cookie: &str,
    (from, to): (&str, &str),
    codes: &[&str],
) -> String {
    let created = expect(
        &send_transfer(app, cookie, transfer_body(from, to, codes)).await,
        StatusCode::CREATED,
    );
    id_of(&created)
}

pub async fn receive_units(app: &Router, cookie: &str, id: &str, codes: &[&str]) -> Reply {
    let path = format!("/stock/transfers/{id}/receive");
    post(app, cookie, &path, json!({ "unit_codes": codes })).await
}

pub async fn complete(app: &Router, cookie: &str, id: &str, missing: Option<&str>) -> Reply {
    let path = format!("/stock/transfers/{id}/complete");
    post(app, cookie, &path, json!({ "missing": missing })).await
}

pub async fn show_transfer(app: &Router, cookie: &str, id: &str) -> Reply {
    get(app, &format!("/stock/transfers/{id}"), cookie).await
}

/// `code → state` of a transfer's units.
pub fn unit_states(transfer: &Value) -> Vec<(String, String)> {
    let units = transfer
        .pointer("/units")
        .and_then(Value::as_array)
        .unwrap();
    units
        .iter()
        .map(|u| {
            let field = |name: &str| text(u, name).unwrap();
            (field("/code"), field("/state"))
        })
        .collect()
}

pub async fn open_count(app: &Router, cookie: &str, store: &str) -> Reply {
    let body =
        json!({ "store_id": store, "idempotency_key": Uuid::now_v7(), "note": "Inventário" });
    post(app, cookie, "/stock/counts", body).await
}

/// Opens a count and returns its id.
pub async fn count(app: &Router, cookie: &str, store: &str) -> String {
    let opened = expect(&open_count(app, cookie, store).await, StatusCode::CREATED);
    id_of(&opened)
}

pub async fn scan(app: &Router, cookie: &str, id: &str, codes: &[&str]) -> Reply {
    let path = format!("/stock/counts/{id}/scans");
    post(app, cookie, &path, json!({ "unit_codes": codes })).await
}

pub async fn close(app: &Router, cookie: &str, id: &str, missing: &str, bring_here: bool) -> Reply {
    let path = format!("/stock/counts/{id}/close");
    post(
        app,
        cookie,
        &path,
        json!({ "missing": missing, "bring_here": bring_here }),
    )
    .await
}

/// Codes of a list of `UnitLine`s (or of `{ unit, why }` pairs, with `why`).
pub fn codes_in(lines: &Value) -> Vec<String> {
    let lines = lines.as_array().unwrap();
    lines
        .iter()
        .map(|line| {
            let unit = line.get("unit").unwrap_or(line);
            let code = text(unit, "/code").unwrap();
            match text(line, "/why") {
                Some(why) => format!("{code}:{why}"),
                None => code,
            }
        })
        .collect()
}

/// A unit's status and store name, as `who` sees it (`None` = 404).
pub async fn where_is(app: &Router, who: &str, code: &str) -> Option<(String, Option<String>)> {
    let reply = get(app, &format!("/stock/units/{code}"), who).await;
    if reply.status == StatusCode::NOT_FOUND {
        return None;
    }
    let unit = expect(&reply, StatusCode::OK);
    let store = text(&unit, "/store/name");
    Some((text(&unit, "/status").unwrap(), store))
}

/// `(kind, from, to, reference kind)` of a unit's history, as `who` sees it.
pub async fn history(app: &Router, who: &str, code: &str) -> Vec<[Option<String>; 4]> {
    let unit = expect(
        &get(app, &format!("/stock/units/{code}"), who).await,
        StatusCode::OK,
    );
    let moves = unit.pointer("/history").and_then(Value::as_array).unwrap();
    moves
        .iter()
        .map(|m| {
            [
                text(m, "/kind"),
                text(m, "/from_store/name"),
                text(m, "/to_store/name"),
                text(m, "/reference/kind"),
            ]
        })
        .collect()
}

/// The string at `pointer` (`/store/name`), if there is one.
fn text(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .map(str::to_owned)
}
