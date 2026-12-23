//! Costs and profit leave the server only for callers holding `costs.view`
//! (migration 0019; `platform::auth::cost`). Two guards:
//! - the contract: every cost or profit property of a response schema is a
//!   `ShownCost` (nullable, built only through `CostSight`), so a new DTO
//!   can't carry a plain integer cost;
//! - per route, a caller without `costs.view` gets no non-null cost or profit
//!   anywhere in the JSON, and one with it gets the cents.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{expect, id_of, post};
use support::inventory::{codes_of, entry_body, post_entry, set_members};
use support::links::{confirm, link_shop};
use support::sales::{sales_shop, scan_for_sale, sell, show_sale};
use support::team::{get, join, my_id};

const SHOWN_COST: &str = "#/components/schemas/ShownCost";

fn costly(name: &str) -> bool {
    name.contains("cost") || name.contains("profit")
}

/// (schema, property) of every cost/profit property outside a request body
/// that isn't a `ShownCost`.
fn plain_costs(spec: &Value) -> Vec<String> {
    let schemas = spec["components"]["schemas"].as_object().unwrap();
    let mut found = Vec::new();
    for (schema, body) in schemas
        .iter()
        .filter(|(name, _)| !name.ends_with("Request"))
    {
        let Some(properties) = body["properties"].as_object() else {
            continue;
        };
        for (name, property) in properties.iter().filter(|(name, _)| costly(name)) {
            if property["$ref"] != SHOWN_COST {
                found.push(format!("{schema}.{name}"));
            }
        }
    }
    found
}

#[test]
fn every_cost_or_profit_in_a_response_is_a_shown_cost() {
    let spec: Value = serde_json::from_str(include_str!("../../../openapi.json")).unwrap();
    assert_eq!(plain_costs(&spec), Vec::<String>::new());
    let probe = json!({ "components": { "schemas": {
        "Leaky": { "properties": { "unit_cost_cents": { "type": "integer" } } },
        "LeakyRequest": { "properties": { "unit_cost_cents": { "type": "integer" } } } } } });
    assert_eq!(
        plain_costs(&probe),
        ["Leaky.unit_cost_cents"],
        "the guard sees a leak"
    );
}

/// Paths of every non-null cost/profit value in `json`.
fn visible_costs(json: &Value, path: &str, found: &mut Vec<String>) {
    match json {
        Value::Object(fields) => {
            for (key, value) in fields {
                let here = format!("{path}.{key}");
                if costly(key) && !value.is_null() {
                    found.push(here.clone());
                }
                visible_costs(value, &here, found);
            }
        }
        Value::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                visible_costs(item, &format!("{path}[{i}]"), found);
            }
        }
        _ => {}
    }
}

fn costs_in(json: &Value) -> Vec<String> {
    let mut found = Vec::new();
    visible_costs(json, "", &mut found);
    found
}

async fn read(app: &Router, cookie: &str, path: &str) -> Value {
    expect(&get(app, path, cookie).await, StatusCode::OK)
}

#[sqlx::test(migrations = "../../migrations")]
async fn sellers_never_see_costs_and_cost_viewers_do(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 2).await;
    let s = &shop.x.s;
    let code = shop.natal_codes[0].clone();
    let entries = read(
        &app,
        &s.shop.operator,
        &format!("/stock/entries?store_id={}", s.natal),
    )
    .await;
    let entry_id = entries["items"][0]["id"].as_str().unwrap().to_owned();
    let sale = sell(&app, &s.shop.seller, &s.natal, &[&code]).await;
    let sale_id = id_of(&sale);
    let routes = [
        format!("/stock/entries/{entry_id}"),
        format!("/stock/entries?store_id={}", s.natal),
        format!("/stock/units/{code}"),
        format!("/sales/units/{}?store_id={}", shop.natal_codes[1], s.natal),
        format!("/sales/{sale_id}"),
        "/sales".to_owned(),
    ];
    assert_eq!(costs_in(&sale), Vec::<String>::new(), "POST /sales");
    for route in &routes {
        assert_eq!(
            costs_in(&read(&app, &s.shop.seller, route).await),
            Vec::<String>::new(),
            "{route}"
        );
    }

    let unit = read(&app, &s.shop.operator, &format!("/stock/units/{code}")).await;
    assert_eq!(unit["cost_cents"], 4990);
    let entry = read(&app, &s.shop.operator, &routes[0]).await;
    assert_eq!(entry["items"][0]["unit_cost_cents"], 4990);
    let scanned = expect(
        &scan_for_sale(&app, &s.shop.manager, &s.natal, &shop.natal_codes[1]).await,
        StatusCode::OK,
    );
    assert_eq!(scanned["cost_cents"], 4990);
    let seen = expect(
        &show_sale(&app, &s.shop.manager, &sale_id).await,
        StatusCode::OK,
    );
    assert_eq!(
        (
            &seen["lines"][0]["unit_cost_cents"],
            &seen["cost_cents"],
            &seen["profit_cents"]
        ),
        (&json!(4990), &json!(4990), &json!(15990 - 4990))
    );
}

/// A payment link shows prices only, from birth to sale; the sale it makes
/// hides its costs like any other.
#[sqlx::test(migrations = "../../migrations")]
async fn a_payment_link_never_carries_costs(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let app = x.app(time::Duration::ZERO);
    let made = x.link(&[0]).await;
    let id = id_of(&made);
    let listed = read(
        &app,
        x.seller(),
        &format!("/payment-links?store_id={}", x.natal()),
    )
    .await;
    assert_eq!(listed["items"][0]["id"], json!(id));
    let sold = expect(&confirm(&app, x.seller(), &id, "pix").await, StatusCode::OK);
    let sale = format!("/sales/{}", sold["sale_id"].as_str().unwrap());
    let shown = read(&app, x.seller(), &format!("/payment-links/{id}")).await;
    for answer in [
        &made,
        &listed,
        &sold,
        &shown,
        &read(&app, x.seller(), &sale).await,
    ] {
        assert_eq!(costs_in(answer), Vec::<String>::new());
    }
    assert!(
        !format!("{made}{listed}{sold}").contains("cost"),
        "not even a field"
    );
}

/// Typing costs (stock.manage) doesn't mean seeing them: a custom role with
/// stock.manage but not costs.view gets its own entry back without costs,
/// created (201) and replayed (200), and no last cost to prefill the next
/// one (`/stock/last-costs`), which the stock operator does get.
#[sqlx::test(migrations = "../../migrations")]
async fn an_entry_returns_no_costs_to_a_receiver_without_costs_view(pool: PgPool) {
    let app = support::app(pool);
    let shop = sales_shop(&app, "acme", 1).await;
    let s = &shop.x.s;
    let role = post(
        &app,
        &s.shop.owner,
        "/roles",
        json!({ "name": "Recebe", "permissions": ["stock.manage"] }),
    )
    .await;
    let role = id_of(&expect(&role, StatusCode::CREATED));
    let (_, receiver) = join(&app, &s.shop.owner, "recebe@acme.test", &[&role]).await;
    let receiver_id = my_id(&app, &receiver).await;
    set_members(
        &app,
        &s.shop.owner,
        &s.jandu,
        &[&s.operator_id, &receiver_id],
    )
    .await;

    let body = entry_body(&s.jandu, &shop.variant, 2, None);
    let created = expect(
        &post_entry(&app, &receiver, body.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(codes_of(&created).len(), 2);
    let replayed = expect(&post_entry(&app, &receiver, body).await, StatusCode::OK);
    assert_eq!(costs_in(&created), Vec::<String>::new());
    assert_eq!(costs_in(&replayed), Vec::<String>::new());
    assert_eq!(created["items"][0]["unit_cost_cents"], Value::Null);

    let last_costs = format!("/stock/last-costs?variant_ids={}", shop.variant);
    let hidden = read(&app, &receiver, &last_costs).await;
    assert_eq!(
        hidden,
        json!([{ "variant_id": shop.variant, "unit_cost_cents": null }])
    );
    let shown = read(&app, &s.shop.operator, &last_costs).await;
    assert_eq!(shown[0]["unit_cost_cents"], 4990);
}
