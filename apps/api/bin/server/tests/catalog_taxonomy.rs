//! Brands, categories and tags through the real router and Postgres, plus
//! who may read and write the catalog.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{
    act, delete, expect, id_of, owner_only, patch, perfume, post, shop, simple_product,
};
use support::team::get;

const UNKNOWN_ID: &str = "00000000-0000-0000-0000-000000000000";

fn names(list: &Value) -> Vec<&str> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|v| v["name"].as_str().unwrap())
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn sellers_read_the_catalog_but_only_catalog_managers_write_it(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let body = json!({ "name": "Natura" });

    let refused = post(&app, &acme.seller, "/catalog/brands", body.clone()).await;
    expect(&refused, StatusCode::FORBIDDEN);
    assert!(
        refused.body.contains("missing permission catalog.manage"),
        "{}",
        refused.body
    );
    for (cookie, name) in [
        (&acme.owner, "Natura"),
        (&acme.manager, "Avon"),
        (&acme.operator, "Eudora"),
    ] {
        let created = post(&app, cookie, "/catalog/brands", json!({ "name": name })).await;
        expect(&created, StatusCode::CREATED);
    }

    let listed = expect(
        &get(&app, "/catalog/brands", &acme.seller).await,
        StatusCode::OK,
    );
    assert_eq!(names(&listed), ["Avon", "Eudora", "Natura"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn brand_names_are_unique_ignoring_case_and_renamable(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let natura = expect(
        &post(&app, &ana, "/catalog/brands", json!({ "name": " Natura " })).await,
        StatusCode::CREATED,
    );
    assert_eq!(
        natura,
        json!({ "id": natura["id"], "name": "Natura", "product_count": 0 })
    );

    let duplicate = post(&app, &ana, "/catalog/brands", json!({ "name": "NATURA" })).await;
    expect(&duplicate, StatusCode::CONFLICT);
    let blank = post(&app, &ana, "/catalog/brands", json!({ "name": "  " })).await;
    expect(&blank, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(blank.body.contains("name"), "{}", blank.body);

    let path = format!("/catalog/brands/{}", id_of(&natura));
    let renamed = expect(
        &patch(&app, &ana, &path, json!({ "name": "Natura Cosméticos" })).await,
        StatusCode::OK,
    );
    assert_eq!(renamed["name"], "Natura Cosméticos");
    let missing = patch(
        &app,
        &ana,
        &format!("/catalog/brands/{UNKNOWN_ID}"),
        json!({ "name": "X" }),
    )
    .await;
    expect(&missing, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn suggested_brands_are_added_once(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    expect(
        &post(&app, &ana, "/catalog/brands", json!({ "name": "avon" })).await,
        StatusCode::CREATED,
    );

    let first = expect(
        &act(&app, &ana, "/catalog/brands/suggested").await,
        StatusCode::OK,
    );
    let again = expect(
        &act(&app, &ana, "/catalog/brands/suggested").await,
        StatusCode::OK,
    );

    assert_eq!(names(&first), ["avon", "Eudora", "Natura", "O Boticário"]);
    assert_eq!(first, again);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_brand_in_use_is_kept_even_by_an_archived_product(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let brand = expect(
        &post(&app, &ana, "/catalog/brands", json!({ "name": "Natura" })).await,
        StatusCode::CREATED,
    );
    let product = simple_product(&app, &ana, "Sabonete", 500).await;
    let product_path = format!("/catalog/products/{}", id_of(&product));
    let body = json!({ "brand_id": brand["id"] });
    expect(
        &patch(&app, &ana, &product_path, body).await,
        StatusCode::OK,
    );
    expect(
        &act(&app, &ana, &format!("{product_path}/archive")).await,
        StatusCode::OK,
    );

    let brand_path = format!("/catalog/brands/{}", id_of(&brand));
    let in_use = delete(&app, &ana, &brand_path).await;
    expect(&in_use, StatusCode::CONFLICT);
    let listed = expect(&get(&app, "/catalog/brands", &ana).await, StatusCode::OK);
    assert_eq!(listed[0]["product_count"], 1);

    expect(
        &patch(&app, &ana, &product_path, json!({ "brand_id": null })).await,
        StatusCode::OK,
    );
    expect(
        &delete(&app, &ana, &brand_path).await,
        StatusCode::NO_CONTENT,
    );
    expect(
        &delete(&app, &ana, &brand_path).await,
        StatusCode::NOT_FOUND,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn categories_form_a_two_level_tree(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let perfumes = expect(
        &post(
            &app,
            &ana,
            "/catalog/categories",
            json!({ "name": "Perfumes" }),
        )
        .await,
        StatusCode::CREATED,
    );
    let child = json!({ "name": "Feminino", "parent_id": perfumes["id"] });
    let feminino = expect(
        &post(&app, &ana, "/catalog/categories", child.clone()).await,
        StatusCode::CREATED,
    );
    assert_eq!(feminino["parent_id"], perfumes["id"]);

    let third_level = json!({ "name": "Florais", "parent_id": feminino["id"] });
    let refused = post(&app, &ana, "/catalog/categories", third_level).await;
    expect(&refused, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(refused.body.contains("subcategory"), "{}", refused.body);
    expect(
        &post(&app, &ana, "/catalog/categories", child).await,
        StatusCode::CONFLICT,
    );
    let elsewhere = json!({ "name": "Feminino" });
    expect(
        &post(&app, &ana, "/catalog/categories", elsewhere).await,
        StatusCode::CREATED,
    );
    let unknown_parent = json!({ "name": "X", "parent_id": UNKNOWN_ID });
    expect(
        &post(&app, &ana, "/catalog/categories", unknown_parent).await,
        StatusCode::NOT_FOUND,
    );

    let tree = expect(
        &get(&app, "/catalog/categories", &ana).await,
        StatusCode::OK,
    );
    assert_eq!(names(&tree), ["Feminino", "Perfumes"]);
    assert_eq!(names(&tree[1]["children"]), ["Feminino"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_category_with_products_or_children_is_not_deleted(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let tree = expect(
        &act(&app, &ana, "/catalog/categories/suggested").await,
        StatusCode::OK,
    );
    let perfumes = &tree
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Perfumes")
        .unwrap();
    let masculino = &perfumes["children"][1];
    assert_eq!(masculino["name"], "Masculino");
    let product = simple_product(&app, &ana, "Kaiak", 100).await;
    let body = json!({ "category_id": masculino["id"] });
    expect(
        &patch(
            &app,
            &ana,
            &format!("/catalog/products/{}", id_of(&product)),
            body,
        )
        .await,
        StatusCode::OK,
    );

    let tree = expect(
        &get(&app, "/catalog/categories", &ana).await,
        StatusCode::OK,
    );
    let perfumes = tree
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Perfumes")
        .unwrap();
    assert_eq!(
        perfumes["product_count"], 1,
        "a parent counts its subcategories' products"
    );
    let parent = delete(
        &app,
        &ana,
        &format!("/catalog/categories/{}", id_of(perfumes)),
    )
    .await;
    expect(&parent, StatusCode::CONFLICT);
    let used = delete(
        &app,
        &ana,
        &format!("/catalog/categories/{}", id_of(masculino)),
    )
    .await;
    expect(&used, StatusCode::CONFLICT);
    let feminino = &perfumes["children"][0];
    expect(
        &delete(
            &app,
            &ana,
            &format!("/catalog/categories/{}", id_of(feminino)),
        )
        .await,
        StatusCode::NO_CONTENT,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn suggested_categories_are_added_once_with_their_subcategories(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;

    let first = expect(
        &act(&app, &ana, "/catalog/categories/suggested").await,
        StatusCode::OK,
    );
    let again = expect(
        &act(&app, &ana, "/catalog/categories/suggested").await,
        StatusCode::OK,
    );

    assert_eq!(first, again);
    assert_eq!(
        names(&first),
        [
            "Cabelos",
            "Hidratantes",
            "Infantil",
            "Maquiagem",
            "Perfumes",
            "Sabonetes"
        ]
    );
    for parent in [&first[1], &first[4]] {
        assert_eq!(names(&parent["children"]), ["Feminino", "Masculino"]);
    }
    let path = format!("/catalog/categories/{}", id_of(&first[0]));
    let renamed = expect(
        &patch(&app, &ana, &path, json!({ "name": "Cabelo" })).await,
        StatusCode::OK,
    );
    assert_eq!(renamed["name"], "Cabelo");
}

#[sqlx::test(migrations = "../../migrations")]
async fn tags_come_from_products_and_are_deleted_only_when_unused(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = perfume(&app, &ana).await;

    let tags = expect(&get(&app, "/catalog/tags", &ana).await, StatusCode::OK);
    assert_eq!(names(&tags), ["Amadeirado", "Fresco"]);
    assert_eq!(tags[0]["product_count"], 1);
    let in_use = delete(&app, &ana, &format!("/catalog/tags/{}", id_of(&tags[0]))).await;
    expect(&in_use, StatusCode::CONFLICT);

    let path = format!("/catalog/products/{}", id_of(&product));
    let updated = expect(
        &patch(&app, &ana, &path, json!({ "tags": ["FRESCO", "Doce"] })).await,
        StatusCode::OK,
    );
    assert_eq!(
        names(&updated["tags"]),
        ["Doce", "Fresco"],
        "existing tags keep their spelling"
    );
    expect(
        &delete(&app, &ana, &format!("/catalog/tags/{}", id_of(&tags[0]))).await,
        StatusCode::NO_CONTENT,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_companys_catalog_is_invisible_and_untouchable(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let eve = owner_only(&app, "globex").await;
    let brand = expect(
        &post(&app, &ana, "/catalog/brands", json!({ "name": "Natura" })).await,
        StatusCode::CREATED,
    );
    let category = expect(
        &post(
            &app,
            &ana,
            "/catalog/categories",
            json!({ "name": "Perfumes" }),
        )
        .await,
        StatusCode::CREATED,
    );
    perfume(&app, &ana).await;
    let tag = expect(&get(&app, "/catalog/tags", &ana).await, StatusCode::OK)[0].clone();

    for list in ["/catalog/brands", "/catalog/categories", "/catalog/tags"] {
        assert_eq!(
            expect(&get(&app, list, &eve).await, StatusCode::OK),
            json!([]),
            "{list}"
        );
    }
    let brand_path = format!("/catalog/brands/{}", id_of(&brand));
    let category_path = format!("/catalog/categories/{}", id_of(&category));
    expect(
        &patch(&app, &eve, &brand_path, json!({ "name": "Mine" })).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &delete(&app, &eve, &brand_path).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &delete(&app, &eve, &category_path).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &delete(&app, &eve, &format!("/catalog/tags/{}", id_of(&tag))).await,
        StatusCode::NOT_FOUND,
    );
    let foreign_parent = json!({ "name": "Sub", "parent_id": category["id"] });
    expect(
        &post(&app, &eve, "/catalog/categories", foreign_parent).await,
        StatusCode::NOT_FOUND,
    );
    let foreign_refs =
        json!({ "name": "X", "brand_id": brand["id"], "variants": [{ "sale_price_cents": 1 }] });
    expect(
        &post(&app, &eve, "/catalog/products", foreign_refs).await,
        StatusCode::NOT_FOUND,
    );
    let foreign_category = json!({ "name": "X", "category_id": category["id"], "variants": [{ "sale_price_cents": 1 }] });
    expect(
        &post(&app, &eve, "/catalog/products", foreign_category).await,
        StatusCode::NOT_FOUND,
    );
}
