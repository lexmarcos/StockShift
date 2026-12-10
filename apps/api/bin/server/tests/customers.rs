//! Customers over HTTP: company-wide, phone stored as digits and unique per
//! company, searched by folded name or phone digits, archived not deleted.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{act, expect, id_of, shop};
use support::sales::{customer_id, new_customer, patch_customer};
use support::team::get;

fn names(page: &Value) -> Vec<String> {
    let items = page["items"].as_array().unwrap();
    items
        .iter()
        .map(|c| c["name"].as_str().unwrap().to_owned())
        .collect()
}

async fn search(app: &axum::Router, cookie: &str, query: &str) -> Value {
    expect(
        &get(app, &format!("/customers?{query}"), cookie).await,
        StatusCode::OK,
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_customer_has_a_name_and_a_brazilian_phone_once(pool: PgPool) {
    let app = support::app(pool);
    let shop = shop(&app, "acme").await;
    let created = new_customer(
        &app,
        &shop.seller,
        "  Maria José ",
        Some("+55 (84) 99876-5432"),
    )
    .await;
    let maria = expect(&created, StatusCode::CREATED);
    assert_eq!(
        (&maria["name"], &maria["phone"]),
        (&json!("Maria José"), &json!("84998765432"))
    );

    let same = new_customer(&app, &shop.manager, "Outra", Some("084 99876 5432")).await;
    assert_eq!(same.status, StatusCode::CONFLICT, "{}", same.body);
    assert!(same.body.contains("84998765432"), "{}", same.body);
    for bad in ["84 8876-5432", "(84) 99876-543", "ramal 2"] {
        let refused = new_customer(&app, &shop.seller, "Bia", Some(bad)).await;
        assert_eq!(
            refused.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{bad}: {}",
            refused.body
        );
    }
    let blank = new_customer(&app, &shop.seller, " ", None).await;
    assert_eq!(blank.status, StatusCode::UNPROCESSABLE_ENTITY);

    let id = id_of(&maria);
    let bia = customer_id(&app, &shop.seller, "Bia").await;
    let taken = patch_customer(&app, &shop.seller, &bia, json!({ "phone": "84998765432" })).await;
    assert_eq!(taken.status, StatusCode::CONFLICT, "{}", taken.body);
    let renamed = patch_customer(&app, &shop.seller, &id, json!({ "name": "Maria J." })).await;
    let renamed = expect(&renamed, StatusCode::OK);
    assert_eq!(
        (&renamed["name"], &renamed["phone"]),
        (&json!("Maria J."), &json!("84998765432"))
    );
    let cleared = expect(
        &patch_customer(&app, &shop.seller, &id, json!({ "phone": "" })).await,
        StatusCode::OK,
    );
    assert_eq!(cleared["phone"], Value::Null);
    let shown = expect(
        &get(&app, &format!("/customers/{id}"), &shop.manager).await,
        StatusCode::OK,
    );
    assert_eq!(shown["name"], "Maria J.");
}

#[sqlx::test(migrations = "../../migrations")]
async fn customers_are_found_by_folded_name_or_phone_digits(pool: PgPool) {
    let app = support::app(pool);
    let shop = shop(&app, "acme").await;
    new_customer(&app, &shop.seller, "José Ávila", Some("84 3321-1234")).await;
    new_customer(&app, &shop.seller, "Ana", Some("84 99999-0000")).await;
    new_customer(&app, &shop.seller, "100% Maria", None).await;
    assert_eq!(
        names(&search(&app, &shop.seller, "search=jose%20avila").await),
        ["José Ávila"]
    );
    assert_eq!(
        names(&search(&app, &shop.seller, "search=3321-12").await),
        ["José Ávila"]
    );
    assert_eq!(
        names(&search(&app, &shop.seller, "search=%25").await),
        ["100% Maria"]
    );
    assert_eq!(
        names(&search(&app, &shop.seller, "").await),
        ["100% Maria", "Ana", "José Ávila"]
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn customers_page_by_name_and_archive_instead_of_deleting(pool: PgPool) {
    let app = support::app(pool);
    let shop = shop(&app, "acme").await;
    for n in 0..31 {
        customer_id(&app, &shop.seller, &format!("Cliente {n:02}")).await;
    }
    let first = search(&app, &shop.seller, "").await;
    assert_eq!(first["items"].as_array().unwrap().len(), 30);
    let cursor = first["next_cursor"].as_str().unwrap();
    let second = search(&app, &shop.seller, &format!("cursor={cursor}")).await;
    assert_eq!(
        (names(&second), &second["next_cursor"]),
        (vec!["Cliente 30".to_owned()], &Value::Null)
    );
    let garbage = get(&app, "/customers?cursor=nope", &shop.seller).await;
    assert_eq!(garbage.status, StatusCode::UNPROCESSABLE_ENTITY);

    let id = first["items"][0]["id"].as_str().unwrap().to_owned();
    let archived = expect(
        &act(&app, &shop.seller, &format!("/customers/{id}/archive")).await,
        StatusCode::OK,
    );
    assert_eq!(archived["archived"], true);
    assert_eq!(
        names(&search(&app, &shop.seller, "archived=true").await),
        ["Cliente 00"]
    );
    assert!(!names(&search(&app, &shop.seller, "").await).contains(&"Cliente 00".to_owned()));
    expect(
        &act(&app, &shop.seller, &format!("/customers/{id}/unarchive")).await,
        StatusCode::OK,
    );
    assert_eq!(
        names(&search(&app, &shop.seller, "archived=true").await),
        Vec::<String>::new()
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn customers_need_a_sales_permission_and_stay_in_their_company(pool: PgPool) {
    let app = support::app(pool);
    let shop = shop(&app, "acme").await;
    let id = customer_id(&app, &shop.seller, "Ana").await;
    let operator = get(&app, "/customers", &shop.operator).await;
    assert_eq!(operator.status, StatusCode::FORBIDDEN, "{}", operator.body);
    let create = new_customer(&app, &shop.operator, "Bia", None).await;
    assert_eq!(create.status, StatusCode::FORBIDDEN);

    let other = support::catalog::owner_only(&app, "other").await;
    assert_eq!(
        get(&app, &format!("/customers/{id}"), &other).await.status,
        StatusCode::NOT_FOUND
    );
    let edit = patch_customer(&app, &other, &id, json!({ "name": "X" })).await;
    assert_eq!(edit.status, StatusCode::NOT_FOUND);
    assert_eq!(names(&search(&app, &other, "").await), Vec::<String>::new());
}
