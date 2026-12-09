//! Stores, members and store prices through the real router.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{act, delete, expect, patch, post};
use support::inventory::{create_store, product_variant, put, receive, set_members, stores};
use support::team::{get, my_id};

fn names(list: &Value) -> Vec<String> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].as_str().unwrap().to_owned())
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn each_user_lists_only_the_stores_they_can_access(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;

    let owner = expect(&get(&app, "/stores", &s.shop.owner).await, StatusCode::OK);
    let seller = expect(&get(&app, "/stores", &s.shop.seller).await, StatusCode::OK);
    let manager = expect(&get(&app, "/stores", &s.shop.manager).await, StatusCode::OK);

    assert_eq!(names(&owner), ["Janduís", "Natal"]);
    assert_eq!(names(&seller), ["Natal"]);
    assert_eq!(names(&manager), Vec::<String>::new());
    assert_eq!(owner[0]["unit_count"], 0);
    assert_eq!(owner[0]["archived"], false);
}

#[sqlx::test(migrations = "../../migrations")]
async fn managers_create_rename_and_archive_stores_sellers_cant(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;

    let refused = post(&app, &s.shop.seller, "/stores", json!({ "name": "Caicó" })).await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN, "{}", refused.body);
    assert!(refused.body.contains("stores.manage"), "{}", refused.body);
    let created = create_store(&app, &s.shop.manager, "  Caicó ").await;
    let listed = expect(&get(&app, "/stores", &s.shop.manager).await, StatusCode::OK);
    assert_eq!(names(&listed), ["Caicó"], "the creator becomes a member");

    let taken = post(&app, &s.shop.owner, "/stores", json!({ "name": "natal" })).await;
    assert_eq!(taken.status, StatusCode::CONFLICT, "{}", taken.body);
    let blank = post(&app, &s.shop.owner, "/stores", json!({ "name": " " })).await;
    assert_eq!(
        blank.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        blank.body
    );

    let renamed = patch(
        &app,
        &s.shop.manager,
        &format!("/stores/{created}"),
        json!({ "name": "Caicó Centro" }),
    )
    .await;
    assert_eq!(expect(&renamed, StatusCode::OK)["name"], "Caicó Centro");
    let archived = act(&app, &s.shop.manager, &format!("/stores/{created}/archive")).await;
    assert_eq!(expect(&archived, StatusCode::OK)["archived"], true);
    let back = act(
        &app,
        &s.shop.manager,
        &format!("/stores/{created}/unarchive"),
    )
    .await;
    assert_eq!(expect(&back, StatusCode::OK)["archived"], false);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_store_with_stock_cant_be_archived(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    receive(&app, &s.shop.operator, &s.natal, &variant, 2).await;

    let refused = act(&app, &s.shop.owner, &format!("/stores/{}/archive", s.natal)).await;

    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    assert!(refused.body.contains("units in stock"), "{}", refused.body);
    let listed = expect(&get(&app, "/stores", &s.shop.owner).await, StatusCode::OK);
    assert_eq!(listed[1]["unit_count"], 2);
}

/// Another store of the company, or another company's store: the same 404.
#[sqlx::test(migrations = "../../migrations")]
async fn stores_outside_the_callers_reach_are_404(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let other = stores(&app, "other").await;
    for store in [&s.jandu, &other.natal] {
        let path = format!("/stores/{store}/prices?variant_ids={}", uuid::Uuid::nil());
        let reply = get(&app, &path, &s.shop.seller).await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_FOUND,
            "{path}: {}",
            reply.body
        );
        let renamed = patch(
            &app,
            &s.shop.manager,
            &format!("/stores/{store}"),
            json!({ "name": "X" }),
        )
        .await;
        assert_eq!(renamed.status, StatusCode::NOT_FOUND, "{}", renamed.body);
        let members = get(&app, &format!("/stores/{store}/members"), &s.shop.manager).await;
        assert_eq!(members.status, StatusCode::NOT_FOUND, "{}", members.body);
    }
    let foreign = get(
        &app,
        &format!("/stores/{}/members", other.natal),
        &s.shop.owner,
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND, "{}", foreign.body);
}

#[sqlx::test(migrations = "../../migrations")]
async fn members_are_replaced_within_reach(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let manager_id = my_id(&app, &s.shop.manager).await;
    let owner_id = my_id(&app, &s.shop.owner).await;
    let path = format!("/stores/{}/members", s.natal);
    set_members(
        &app,
        &s.shop.owner,
        &s.natal,
        &[&manager_id, &s.seller_id, &s.operator_id],
    )
    .await;

    let swapped = set_members(
        &app,
        &s.shop.manager,
        &s.natal,
        &[&manager_id, &s.operator_id],
    )
    .await;
    assert_eq!(swapped.as_array().unwrap().len(), 2);
    assert!(
        swapped
            .as_array()
            .unwrap()
            .iter()
            .all(|m| m["email"].as_str().unwrap().ends_with("@acme.test"))
    );

    let outranked = put(
        &app,
        &s.shop.manager,
        &path,
        json!({ "user_ids": [manager_id, owner_id] }),
    )
    .await;
    assert_eq!(
        outranked.status,
        StatusCode::FORBIDDEN,
        "{}",
        outranked.body
    );
    let unknown = put(
        &app,
        &s.shop.manager,
        &path,
        json!({ "user_ids": [uuid::Uuid::now_v7()] }),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND, "{}", unknown.body);
    let seller = put(&app, &s.shop.seller, &path, json!({ "user_ids": [] })).await;
    assert_eq!(seller.status, StatusCode::FORBIDDEN, "{}", seller.body);
    let read = expect(&get(&app, &path, &s.shop.manager).await, StatusCode::OK);
    assert_eq!(read, swapped, "refused writes changed nothing");
    let seller_read = get(&app, &path, &s.shop.seller).await;
    assert_eq!(
        seller_read.status,
        StatusCode::FORBIDDEN,
        "{}",
        seller_read.body
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_users_stores_follow_membership_and_owners_get_all(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let owner_id = my_id(&app, &s.shop.owner).await;
    let other = stores(&app, "other").await;

    let seller = expect(
        &get(
            &app,
            &format!("/users/{}/stores", s.seller_id),
            &s.shop.owner,
        )
        .await,
        StatusCode::OK,
    );
    let operator = expect(
        &get(
            &app,
            &format!("/users/{}/stores", s.operator_id),
            &s.shop.manager,
        )
        .await,
        StatusCode::OK,
    );
    let owner = expect(
        &get(&app, &format!("/users/{owner_id}/stores"), &s.shop.owner).await,
        StatusCode::OK,
    );
    let foreign = get(
        &app,
        &format!("/users/{}/stores", other.seller_id),
        &s.shop.owner,
    )
    .await;
    let refused = get(
        &app,
        &format!("/users/{}/stores", s.seller_id),
        &s.shop.operator,
    )
    .await;

    assert_eq!(names(&seller), ["Natal"]);
    assert_eq!(
        names(&operator),
        Vec::<String>::new(),
        "the manager sees neither store"
    );
    assert_eq!(names(&owner), ["Janduís", "Natal"]);
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
    assert_eq!(refused.status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn store_prices_override_the_catalog_price(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let kaiak = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let essencial = product_variant(&app, &s.shop.owner, "Essencial", 20990).await;
    let price_path = format!("/stores/{}/prices/{kaiak}", s.natal);
    let list = format!("/stores/{}/prices?variant_ids={kaiak},{essencial}", s.natal);

    let set = put(
        &app,
        &s.shop.owner,
        &price_path,
        json!({ "sale_price_cents": 14990 }),
    )
    .await;
    assert_eq!(expect(&set, StatusCode::OK)["overridden"], true);
    let prices = expect(&get(&app, &list, &s.shop.seller).await, StatusCode::OK);
    assert_eq!(
        prices,
        json!([
            { "variant_id": kaiak, "sale_price_cents": 14990, "overridden": true },
            { "variant_id": essencial, "sale_price_cents": 20990, "overridden": false },
        ])
    );
    let jandu = format!("/stores/{}/prices?variant_ids={kaiak}", s.jandu);
    let jandu = expect(&get(&app, &jandu, &s.shop.operator).await, StatusCode::OK);
    assert_eq!(
        jandu[0]["sale_price_cents"], 15990,
        "the override is Natal's only"
    );

    let seller = put(
        &app,
        &s.shop.seller,
        &price_path,
        json!({ "sale_price_cents": 1 }),
    )
    .await;
    assert_eq!(seller.status, StatusCode::FORBIDDEN);
    let negative = put(
        &app,
        &s.shop.owner,
        &price_path,
        json!({ "sale_price_cents": -1 }),
    )
    .await;
    assert_eq!(negative.status, StatusCode::UNPROCESSABLE_ENTITY);
    let unknown = put(
        &app,
        &s.shop.owner,
        &format!("/stores/{}/prices/{}", s.natal, uuid::Uuid::nil()),
        json!({ "sale_price_cents": 1 }),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    let bad_ids = get(
        &app,
        &format!("/stores/{}/prices?variant_ids=abc", s.natal),
        &s.shop.seller,
    )
    .await;
    assert_eq!(bad_ids.status, StatusCode::UNPROCESSABLE_ENTITY);

    assert_eq!(
        delete(&app, &s.shop.owner, &price_path).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        delete(&app, &s.shop.owner, &price_path).await.status,
        StatusCode::NO_CONTENT
    );
    let back = expect(&get(&app, &list, &s.shop.seller).await, StatusCode::OK);
    assert_eq!(back[0]["sale_price_cents"], 15990);
    assert_eq!(back[0]["overridden"], false);
}
