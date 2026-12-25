//! Stock entries through the real router: unit codes, idempotency (also
//! under concurrency), validation, store scope and code collisions.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::sync::Arc;

use axum::http::StatusCode;
use inventory_domain::UnitCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{act, expect};
use support::inventory::{
    ScriptedUnitCodes, app_with, codes_of, entry_body, post_entry, product_variant, receive, stores,
};
use support::team::get;

#[sqlx::test(migrations = "../../migrations")]
async fn an_entry_creates_one_coded_unit_per_item(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;

    let reply = post_entry(
        &app,
        &s.shop.operator,
        entry_body(&s.natal, &variant, 3, Some("2027-03-31")),
    )
    .await;

    let entry = expect(&reply, StatusCode::CREATED);
    assert_eq!(entry["store"]["name"], "Natal");
    assert_eq!(entry["note"], "Pedido Natura 123");
    assert_eq!(entry["created_by"]["display_name"], "Member");
    let item = &entry["items"][0];
    assert_eq!(item["variant"]["product"]["name"], "Kaiak");
    assert_eq!(item["variant"]["label"], Value::Null);
    assert_eq!(item["lot"]["code"], "L1");
    assert_eq!(item["lot"]["expires_on"], "2027-03-31");
    assert_eq!(
        (item["quantity"].clone(), item["unit_cost_cents"].clone()),
        (json!(3), json!(4990))
    );
    let codes = codes_of(&entry);
    assert_eq!(codes.len(), 3);
    for code in &codes {
        assert_eq!(
            UnitCode::parse(code).unwrap().as_str(),
            code,
            "a valid, canonical code"
        );
    }
    let shown = expect(
        &get(
            &app,
            &format!("/stock/entries/{}", entry["id"].as_str().unwrap()),
            &s.shop.seller,
        )
        .await,
        StatusCode::OK,
    );
    // The seller reprints without the cost: she lacks costs.view (0019).
    let mut without_cost = entry.clone();
    without_cost["items"][0]["unit_cost_cents"] = Value::Null;
    assert_eq!(shown, without_cost, "reprinting shows the same codes");
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_key_returns_the_same_entry(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let body = entry_body(&s.natal, &variant, 2, None);

    let first = expect(
        &post_entry(&app, &s.shop.operator, body.clone()).await,
        StatusCode::CREATED,
    );
    let mut changed = body.clone();
    changed["items"][0]["quantity"] = json!(5);
    let again = expect(
        &post_entry(&app, &s.shop.operator, changed).await,
        StatusCode::OK,
    );

    assert_eq!(again, first);
    let stores = expect(&get(&app, "/stores", &s.shop.owner).await, StatusCode::OK);
    assert_eq!(stores[1]["unit_count"], 2, "no second set of units");
    let other_store = post_entry(&app, &s.shop.seller, body).await;
    assert_eq!(
        other_store.status,
        StatusCode::FORBIDDEN,
        "sellers lack stock.manage"
    );
}

/// Concurrent retries with one key: exactly one entry, every reply is it.
#[sqlx::test(migrations = "../../migrations")]
async fn concurrent_requests_with_one_key_create_one_entry(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let body = entry_body(&s.natal, &variant, 20, None);

    let handles: Vec<_> = (0..6)
        .map(|_| {
            let (app, cookie, body) = (app.clone(), s.shop.operator.clone(), body.clone());
            tokio::spawn(async move { post_entry(&app, &cookie, body).await })
        })
        .collect();
    let mut replies = Vec::new();
    for handle in handles {
        replies.push(handle.await.unwrap());
    }

    let statuses: Vec<StatusCode> = replies.iter().map(|r| r.status).collect();
    assert_eq!(
        statuses
            .iter()
            .filter(|s| **s == StatusCode::CREATED)
            .count(),
        1,
        "{statuses:?}"
    );
    assert!(
        statuses
            .iter()
            .all(|s| *s == StatusCode::CREATED || *s == StatusCode::OK),
        "{statuses:?}"
    );
    let ids: Vec<Value> = replies.iter().map(|r| r.json()["id"].clone()).collect();
    assert!(ids.iter().all(|id| *id == ids[0]), "{ids:?}");
    let page = expect(
        &get(&app, "/stock/entries", &s.shop.owner).await,
        StatusCode::OK,
    );
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["items"][0]["unit_count"], 20);
}

#[sqlx::test(migrations = "../../migrations")]
async fn invalid_entries_are_422_and_unknown_ids_404(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let invalid = [
        ("quantity", entry_body(&s.natal, &variant, 0, None)),
        ("quantity", entry_body(&s.natal, &variant, 501, None)),
        (
            "expires_on",
            entry_body(&s.natal, &variant, 1, Some("2027-02-30")),
        ),
        (
            "items",
            json!({ "store_id": s.natal, "idempotency_key": uuid::Uuid::now_v7(), "items": [] }),
        ),
    ];
    for (field, body) in invalid {
        let reply = post_entry(&app, &s.shop.operator, body).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{field}: {}",
            reply.body
        );
        assert!(reply.body.contains(field), "{field}: {}", reply.body);
    }
    let unknown_variant = entry_body(&s.natal, &uuid::Uuid::nil().to_string(), 1, None);
    assert_eq!(
        post_entry(&app, &s.shop.operator, unknown_variant)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let other = stores(&app, "other").await;
    for store in [&other.natal, &s.jandu] {
        let reply = post_entry(&app, &s.shop.manager, entry_body(store, &variant, 1, None)).await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_FOUND,
            "the manager is in neither store: {}",
            reply.body
        );
    }
    let foreign = get(
        &app,
        &format!("/stock/entries?store_id={}", other.natal),
        &s.shop.owner,
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn an_archived_store_takes_no_entry(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    expect(
        &act(&app, &s.shop.owner, &format!("/stores/{}/archive", s.jandu)).await,
        StatusCode::OK,
    );

    let reply = post_entry(
        &app,
        &s.shop.operator,
        entry_body(&s.jandu, &variant, 1, None),
    )
    .await;

    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert!(reply.body.contains("archived"), "{}", reply.body);
}

/// Members of a store see its entries; others don't, page by page.
#[sqlx::test(migrations = "../../migrations")]
async fn entries_are_listed_newest_first_within_the_callers_stores(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    for _ in 0..31 {
        receive(&app, &s.shop.operator, &s.natal, &variant, 1).await;
    }
    let jandu_entry = receive(&app, &s.shop.operator, &s.jandu, &variant, 1).await;
    assert_eq!(jandu_entry.len(), 1);

    let first = expect(
        &get(&app, "/stock/entries", &s.shop.seller).await,
        StatusCode::OK,
    );
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = expect(
        &get(
            &app,
            &format!("/stock/entries?cursor={cursor}"),
            &s.shop.seller,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(first["items"].as_array().unwrap().len(), 30);
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert_eq!(second["next_cursor"], Value::Null);
    let all: Vec<&Value> = first["items"]
        .as_array()
        .unwrap()
        .iter()
        .chain(second["items"].as_array().unwrap())
        .collect();
    assert!(
        all.iter().all(|e| e["store"]["name"] == "Natal"),
        "the seller never sees Janduís"
    );
    assert!(
        all.windows(2)
            .all(|w| w[0]["created_at"].as_str() >= w[1]["created_at"].as_str())
    );
    let jandu = expect(
        &get(
            &app,
            &format!("/stock/entries?store_id={}", s.jandu),
            &s.shop.operator,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(jandu["items"].as_array().unwrap().len(), 1);
    let garbage = get(&app, "/stock/entries?cursor=nope", &s.shop.seller).await;
    assert_eq!(garbage.status, StatusCode::UNPROCESSABLE_ENTITY);
    let hidden = get(
        &app,
        &format!(
            "/stock/entries/{}",
            jandu["items"][0]["id"].as_str().unwrap()
        ),
        &s.shop.seller,
    )
    .await;
    assert_eq!(hidden.status, StatusCode::NOT_FOUND);
}

/// A generated code the company already uses is retried with a fresh one.
#[sqlx::test(migrations = "../../migrations")]
async fn a_colliding_code_is_replaced_by_a_fresh_one(pool: PgPool) {
    let taken = "7K3QX9M";
    let codes = Arc::new(ScriptedUnitCodes::new(&[taken, taken, taken]));
    let app = app_with(pool, |state| state.inventory.codes = codes);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;

    let first = receive(&app, &s.shop.operator, &s.natal, &variant, 1).await;
    // Next batch: the stored code, then the same code again (a duplicate
    // within the batch), then random ones.
    let second = receive(&app, &s.shop.operator, &s.natal, &variant, 2).await;

    assert_eq!(first, [taken]);
    assert_eq!(second.len(), 2, "{second:?}");
    assert!(
        !second.contains(&taken.to_owned()),
        "the stored code was replaced: {second:?}"
    );
    assert_ne!(second[0], second[1]);
}

/// What the company already owned is recorded as `opening`; an order (the
/// default) as `purchase`. Both keep their cost.
#[sqlx::test(migrations = "../../migrations")]
async fn an_entry_says_whether_it_was_bought_or_already_owned(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let body = entry_body(&s.natal, &variant, 1, None);
    let bought = expect(
        &post_entry(&app, &s.shop.operator, body.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(bought["kind"], "purchase", "the default");

    let mut opening = entry_body(&s.natal, &variant, 1, None);
    opening["kind"] = json!("opening");
    let owned = expect(
        &post_entry(&app, &s.shop.owner, opening.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(owned["kind"], "opening");
    assert_eq!(owned["items"][0]["unit_cost_cents"], 4990);
    // A repeat answers with what was recorded, whatever the body says now.
    opening["kind"] = json!("purchase");
    let replayed = expect(
        &post_entry(&app, &s.shop.owner, opening).await,
        StatusCode::OK,
    );
    assert_eq!(replayed, owned);

    let list = get(&app, "/stock/entries", &s.shop.owner).await;
    let list = expect(&list, StatusCode::OK);
    let kinds: Vec<&Value> = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| &entry["kind"])
        .collect();
    assert_eq!(kinds, ["opening", "purchase"], "newest first");
}

/// An unknown kind is refused naming it; a cost is required in both kinds.
#[sqlx::test(migrations = "../../migrations")]
async fn a_bad_kind_or_an_opening_without_cost_is_refused(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let mut gift = entry_body(&s.natal, &variant, 1, None);
    gift["kind"] = json!("gift");
    let reply = post_entry(&app, &s.shop.operator, gift).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        reply.json()["detail"],
        "kind \"gift\" is unknown, expected purchase or opening"
    );

    let mut free = entry_body(&s.natal, &variant, 1, None);
    free["kind"] = json!("opening");
    free["items"][0]
        .as_object_mut()
        .unwrap()
        .remove("unit_cost_cents");
    let reply = post_entry(&app, &s.shop.operator, free).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    let list = get(&app, "/stock/entries", &s.shop.owner).await;
    assert_eq!(expect(&list, StatusCode::OK)["items"], json!([]));
}
