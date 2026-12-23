//! `/stock/last-costs`: the newest cost any entry of the company recorded
//! per variant (migration 0028), to prefill the next entry on any phone.
//! Hidden costs (no `costs.view`) are checked in `cost_fields.rs`.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::{StatusCode, header};
use serde_json::json;
use sqlx::PgPool;

mod support;

use support::catalog::expect;
use support::client::Reply;
use support::inventory::{entry_body, post_entry, product_variant, stores};
use support::team::get;

/// One unit of `variant` received into `store` at `cents` each.
async fn receive_at(app: &Router, cookie: &str, (store, variant): (&str, &str), cents: i64) {
    let mut body = entry_body(store, variant, 1, None);
    body["items"][0]["unit_cost_cents"] = json!(cents);
    expect(&post_entry(app, cookie, body).await, StatusCode::CREATED);
}

async fn last_costs(app: &Router, cookie: &str, query: &str) -> Reply {
    get(app, &format!("/stock/last-costs?{query}"), cookie).await
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_newest_cost_from_any_store_of_the_company_answers(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let kaiak = product_variant(&app, &s.shop.owner, "Kaiak", 15_990).await;
    let ekos = product_variant(&app, &s.shop.owner, "Ekos", 5_000).await;
    let never = product_variant(&app, &s.shop.owner, "Nunca", 1_000).await;
    receive_at(&app, &s.shop.operator, (&s.natal, &kaiak), 4_990).await;
    receive_at(&app, &s.shop.operator, (&s.jandu, &kaiak), 5_290).await;
    receive_at(&app, &s.shop.operator, (&s.natal, &ekos), 0).await;
    let other = stores(&app, "other").await;
    let theirs = product_variant(&app, &other.shop.owner, "Kaiak", 15_990).await;
    receive_at(&app, &other.shop.operator, (&other.natal, &theirs), 7_000).await;
    let unknown = uuid::Uuid::now_v7().to_string();

    let asked = [&ekos, &never, &kaiak, &unknown, &theirs, &ekos].map(String::as_str);
    let query = format!("variant_ids={}", asked.join(","));
    // The manager belongs to no store: every answer crosses the store scope.
    let answer = expect(
        &last_costs(&app, &s.shop.manager, &query).await,
        StatusCode::OK,
    );
    assert_eq!(
        answer,
        json!([
            { "variant_id": ekos, "unit_cost_cents": 0 },
            { "variant_id": kaiak, "unit_cost_cents": 5_290 },
        ]),
        "order asked, once each; never received, unknown and another company's absent"
    );
    let seller = last_costs(&app, &s.shop.seller, &query).await;
    assert_eq!(seller.status, StatusCode::FORBIDDEN, "no stock.manage");
}

#[sqlx::test(migrations = "../../migrations")]
async fn malformed_or_too_many_ids_are_422_problems(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let id = uuid::Uuid::now_v7().to_string();
    let ok = format!("variant_ids={}", vec![id.as_str(); 200].join(","));
    let reply = last_costs(&app, &s.shop.operator, &ok).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json(), json!([]));

    let too_many = format!("variant_ids={}", vec![id.as_str(); 201].join(","));
    for query in [
        "variant_ids=nope".to_owned(),
        "variant_ids=".to_owned(),
        format!("variant_ids={id},"),
        too_many.clone(),
        String::new(),
    ] {
        let reply = last_costs(&app, &s.shop.operator, &query).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{query}");
        let content_type = reply.headers.get(header::CONTENT_TYPE).unwrap();
        assert_eq!(content_type, "application/problem+json", "{query}");
    }
    let reply = last_costs(&app, &s.shop.operator, &too_many).await;
    assert_eq!(
        reply.json()["detail"],
        "variant_ids: at most 200 ids, got 201"
    );
}
