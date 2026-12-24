//! A variant's net content ("100 ml", "3,5 g") through the real router:
//! tenths plus a unit, set together or cleared together (migration 0030).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{expect, id_of, owner_only, patch, post, simple_product, variant};
use support::team::get;

fn content(amount_tenths: i64, unit: &str) -> Value {
    json!({ "amount_tenths": amount_tenths, "unit": unit })
}

/// Lipstick in grams with a decimal, perfume in ml, a refill without one.
async fn sizes(app: &axum::Router, cookie: &str) -> Value {
    let body = json!({
        "name": "Kit Natura",
        "variants": [
            { "label": "Batom", "net_content": content(35, "g"), "sale_price_cents": 3990 },
            { "label": "Perfume", "net_content": content(1000, "ml"), "sale_price_cents": 15990 },
            { "label": "Refil", "net_content": null, "sale_price_cents": 9990 },
        ],
    });
    expect(
        &post(app, cookie, "/catalog/products", body).await,
        StatusCode::CREATED,
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn variants_are_created_with_grams_millilitres_and_a_decimal(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;

    let product = sizes(&app, &ana).await;

    assert_eq!(variant(&product, "Batom")["net_content"], content(35, "g"));
    assert_eq!(
        variant(&product, "Perfume")["net_content"],
        content(1000, "ml")
    );
    assert_eq!(variant(&product, "Refil")["net_content"], Value::Null);
    let path = format!("/catalog/products/{}", id_of(&product));
    assert_eq!(
        expect(&get(&app, &path, &ana).await, StatusCode::OK),
        product
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_unit_alone_changes_and_null_clears_both(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = sizes(&app, &ana).await;
    let path = format!("/catalog/variants/{}", id_of(variant(&product, "Batom")));

    let in_ml = patch(
        &app,
        &ana,
        &path,
        json!({ "net_content": content(35, "ml") }),
    )
    .await;
    let in_ml = expect(&in_ml, StatusCode::OK);
    assert_eq!(in_ml["net_content"], content(35, "ml"));
    assert_eq!(in_ml["label"], "Batom");
    assert_eq!(in_ml["sale_price_cents"], 3990);

    let kept = patch(&app, &ana, &path, json!({ "sale_price_cents": 4590 })).await;
    assert_eq!(
        expect(&kept, StatusCode::OK)["net_content"],
        content(35, "ml")
    );

    let cleared = patch(&app, &ana, &path, json!({ "net_content": null })).await;
    assert_eq!(expect(&cleared, StatusCode::OK)["net_content"], Value::Null);

    let set = patch(&app, &ana, &path, json!({ "net_content": content(1, "g") })).await;
    assert_eq!(expect(&set, StatusCode::OK)["net_content"], content(1, "g"));
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_range_ends_are_accepted(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = simple_product(&app, &ana, "Sabonete", 500).await;
    let path = format!("/catalog/variants/{}", id_of(&product["variants"][0]));

    for value in [content(1, "g"), content(1_000_000, "ml")] {
        let reply = patch(&app, &ana, &path, json!({ "net_content": value.clone() })).await;
        assert_eq!(expect(&reply, StatusCode::OK)["net_content"], value);
    }
}

/// (net_content as sent, what the 422 says). Half a value never reaches
/// the use case: the body's shape refuses it, naming the field.
fn refused_values() -> Vec<(Value, &'static str)> {
    let range =
        "net_content amount_tenths must be between 1 and 1000000 (0.1 to 100000 g or ml), got";
    vec![
        (
            json!({ "amount_tenths": 35 }),
            "net_content: missing field `unit`",
        ),
        (
            json!({ "unit": "ml" }),
            "net_content: missing field `amount_tenths`",
        ),
        (
            json!({ "amount_tenths": null, "unit": "g" }),
            "net_content.amount_tenths` has the wrong type or value",
        ),
        (
            json!({ "amount_tenths": 35, "unit": null }),
            "net_content.unit` has the wrong type or value",
        ),
        (
            content(35, "kg"),
            "net_content.unit` has the wrong type or value",
        ),
        (
            content(35, "G"),
            "net_content.unit` has the wrong type or value",
        ),
        (
            json!({ "amount_tenths": 3.5, "unit": "g" }),
            "net_content.amount_tenths` has the wrong type or value",
        ),
        (content(0, "g"), range),
        (content(-1, "ml"), range),
        (content(1_000_001, "ml"), range),
    ]
}

#[sqlx::test(migrations = "../../migrations")]
async fn bad_values_are_422_on_create_add_and_update_and_change_nothing(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = sizes(&app, &ana).await;
    let batom = format!("/catalog/variants/{}", id_of(variant(&product, "Batom")));
    let add = format!("/catalog/products/{}/variants", id_of(&product));

    for (value, says) in refused_values() {
        let one = json!({ "label": "Novo", "net_content": value.clone(), "sale_price_cents": 1 });
        let attempts = [
            post(
                &app,
                &ana,
                "/catalog/products",
                json!({ "name": "X", "variants": [one.clone()] }),
            )
            .await,
            post(&app, &ana, &add, one).await,
            patch(&app, &ana, &batom, json!({ "net_content": value.clone() })).await,
        ];
        for reply in attempts {
            expect(&reply, StatusCode::UNPROCESSABLE_ENTITY);
            assert!(reply.body.contains(says), "{value}: {}", reply.body);
        }
    }
    let path = format!("/catalog/products/{}", id_of(&product));
    assert_eq!(
        expect(&get(&app, &path, &ana).await, StatusCode::OK),
        product
    );
    let listed = expect(&get(&app, "/catalog/products", &ana).await, StatusCode::OK);
    assert_eq!(
        listed["items"].as_array().unwrap().len(),
        1,
        "nothing created"
    );
}
