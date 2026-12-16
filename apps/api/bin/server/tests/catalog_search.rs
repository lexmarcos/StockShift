//! Product listing: search, filters, cursor pagination and barcode lookup.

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

use support::catalog::{
    EAN_A, EAN_C, act, expect, id_of, owner_only, patch, perfume, post, simple_product, variant,
};
use support::team::get;

/// Names on one page of `/catalog/products?{query}`.
async fn names(app: &Router, cookie: &str, query: &str) -> Vec<String> {
    let page = expect(
        &get(app, &format!("/catalog/products?{query}"), cookie).await,
        StatusCode::OK,
    );
    page_names(&page)
}

fn page_names(page: &Value) -> Vec<String> {
    let items = page["items"].as_array().unwrap();
    items
        .iter()
        .map(|p| p["name"].as_str().unwrap().to_owned())
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn search_ignores_case_and_accents_and_matches_labels_and_barcodes(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    perfume(&app, &ana).await;
    simple_product(&app, &ana, "Hidratante Ameixa Ônix", 4590).await;
    simple_product(&app, &ana, "Sabonete 100% vegetal", 500).await;

    assert_eq!(
        names(&app, &ana, "search=onix").await,
        ["Hidratante Ameixa Ônix"]
    );
    assert_eq!(
        names(&app, &ana, "search=K%C3%A1IAK").await,
        ["Kaiak Aventura"]
    );
    assert_eq!(
        names(&app, &ana, "search=50%20ML").await,
        ["Kaiak Aventura"]
    );
    assert_eq!(
        names(&app, &ana, &format!("search={EAN_A}")).await,
        ["Kaiak Aventura"]
    );
    assert_eq!(
        names(&app, &ana, "search=4006381").await,
        Vec::<String>::new(),
        "barcodes match exactly"
    );
    assert_eq!(
        names(&app, &ana, "search=100%25").await,
        ["Sabonete 100% vegetal"],
        "% is literal"
    );
    assert_eq!(
        names(&app, &ana, "search=_").await,
        Vec::<String>::new(),
        "_ is literal"
    );
    assert_eq!(
        names(&app, &ana, "search=%20%20").await.len(),
        3,
        "blank = no search"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn filters_by_brand_category_tree_tag_and_archived(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let kaiak = perfume(&app, &ana).await;
    let soap = simple_product(&app, &ana, "Sabonete", 500).await;
    let old = simple_product(&app, &ana, "Antigo", 100).await;
    expect(
        &act(
            &app,
            &ana,
            &format!("/catalog/products/{}/archive", id_of(&old)),
        )
        .await,
        StatusCode::OK,
    );
    let brand = expect(
        &post(&app, &ana, "/catalog/brands", json!({ "name": "Natura" })).await,
        StatusCode::CREATED,
    );
    let tree = expect(
        &act(&app, &ana, "/catalog/categories/suggested").await,
        StatusCode::OK,
    );
    let perfumes = tree
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Perfumes")
        .unwrap();
    let body = json!({ "brand_id": brand["id"], "category_id": perfumes["children"][1]["id"] });
    expect(
        &patch(
            &app,
            &ana,
            &format!("/catalog/products/{}", id_of(&kaiak)),
            body,
        )
        .await,
        StatusCode::OK,
    );

    let only_kaiak = vec!["Kaiak Aventura".to_owned()];
    assert_eq!(names(&app, &ana, "").await, ["Kaiak Aventura", "Sabonete"]);
    assert_eq!(
        names(&app, &ana, &format!("brand_id={}", id_of(&brand))).await,
        only_kaiak
    );
    assert_eq!(
        names(&app, &ana, &format!("category_id={}", id_of(perfumes))).await,
        only_kaiak
    );
    assert_eq!(names(&app, &ana, "tag=FRESCO").await, only_kaiak);
    assert_eq!(names(&app, &ana, "archived=true").await, ["Antigo"]);
    let page = expect(&get(&app, "/catalog/products", &ana).await, StatusCode::OK);
    let summary = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == soap["id"])
        .unwrap();
    let expected = json!({
        "id": soap["id"], "name": "Sabonete", "brand": null, "category": null, "cover_photo": null,
        "variant_count": 1, "price_min_cents": 500, "price_max_cents": 500, "archived": false
    });
    assert_eq!(summary, &expected);
    let kaiak_summary = &page["items"][0];
    assert_eq!(
        (
            kaiak_summary["price_min_cents"].as_i64(),
            kaiak_summary["price_max_cents"].as_i64()
        ),
        (Some(9990), Some(15990))
    );
    assert_eq!(kaiak_summary["category"]["name"], "Masculino");
}

#[sqlx::test(migrations = "../../migrations")]
async fn pages_stay_stable_when_products_are_added_between_requests(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    for name in ["b", "d", "f", "h", "j"] {
        simple_product(&app, &ana, name, 1).await;
    }

    let first = expect(
        &get(&app, "/catalog/products?limit=2", &ana).await,
        StatusCode::OK,
    );
    assert_eq!(page_names(&first), ["b", "d"]);
    let cursor = first["next_cursor"].as_str().unwrap().to_owned();
    simple_product(&app, &ana, "a", 1).await; // before the cursor: never shows up later
    simple_product(&app, &ana, "e", 1).await; // after it: shows up in order
    let second = expect(
        &get(
            &app,
            &format!("/catalog/products?limit=2&cursor={cursor}"),
            &ana,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(page_names(&second), ["e", "f"]);
    let cursor = second["next_cursor"].as_str().unwrap();
    let last = expect(
        &get(
            &app,
            &format!("/catalog/products?limit=2&cursor={cursor}"),
            &ana,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(page_names(&last), ["h", "j"]);
    assert_eq!(last["next_cursor"], Value::Null);
}

#[sqlx::test(migrations = "../../migrations")]
async fn bad_list_parameters_are_problem_json_422(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;

    for query in [
        "limit=0",
        "limit=101",
        "limit=abc",
        "cursor=garbage",
        "brand_id=nope",
        "archived=maybe",
    ] {
        let reply = get(&app, &format!("/catalog/products?{query}"), &ana).await;
        expect(&reply, StatusCode::UNPROCESSABLE_ENTITY);
        let content_type = reply.headers.get("content-type").unwrap();
        assert_eq!(content_type, "application/problem+json", "{query}");
    }
    assert_eq!(names(&app, &ana, "limit=100").await, Vec::<String>::new());
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_scanned_barcode_finds_its_product_and_variant(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = perfume(&app, &ana).await;

    let found = expect(
        &get(&app, &format!("/catalog/barcodes/{EAN_A}"), &ana).await,
        StatusCode::OK,
    );
    assert_eq!(found["product"]["id"], product["id"]);
    assert_eq!(found["product"]["variant_count"], 2);
    assert_eq!(&found["variant"], variant(&product, "100 ml"));

    expect(
        &get(&app, &format!("/catalog/barcodes/{EAN_C}"), &ana).await,
        StatusCode::NOT_FOUND,
    );
    let malformed = get(&app, "/catalog/barcodes/4006381333932", &ana).await;
    expect(&malformed, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(malformed.body.contains("check digit"), "{}", malformed.body);
    expect(
        &act(
            &app,
            &ana,
            &format!("/catalog/products/{}/archive", id_of(&product)),
        )
        .await,
        StatusCode::OK,
    );
    let archived = expect(
        &get(&app, &format!("/catalog/barcodes/{EAN_A}"), &ana).await,
        StatusCode::OK,
    );
    assert_eq!(
        archived["product"]["archived"], true,
        "archived products still answer the scanner"
    );
}

/// The list shows "Perfumes Masculino": a subcategory comes with its parent.
#[sqlx::test(migrations = "../../migrations")]
async fn summaries_name_a_subcategory_with_its_parent(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let tree = expect(
        &act(&app, &ana, "/catalog/categories/suggested").await,
        StatusCode::OK,
    );
    let mut roots = tree.as_array().unwrap().iter();
    let perfumes = roots.find(|c| c["name"] == "Perfumes").unwrap();
    let mut children = perfumes["children"].as_array().unwrap().iter();
    let masculino = children.find(|c| c["name"] == "Masculino").unwrap();
    let kaiak = perfume(&app, &ana).await;
    let soap = simple_product(&app, &ana, "Sabonete", 500).await;
    for (product, category) in [(&kaiak, masculino), (&soap, perfumes)] {
        let path = format!("/catalog/products/{}", id_of(product));
        let body = json!({ "category_id": category["id"] });
        expect(&patch(&app, &ana, &path, body).await, StatusCode::OK);
    }

    let page = expect(&get(&app, "/catalog/products", &ana).await, StatusCode::OK);
    let parent = json!({ "id": perfumes["id"], "name": "Perfumes" });
    assert_eq!(
        page["items"][0]["category"],
        json!({ "id": masculino["id"], "name": "Masculino", "parent": parent })
    );
    assert_eq!(
        page["items"][1]["category"],
        json!({ "id": perfumes["id"], "name": "Perfumes", "parent": null })
    );
    let found = expect(
        &get(&app, &format!("/catalog/barcodes/{EAN_A}"), &ana).await,
        StatusCode::OK,
    );
    assert_eq!(found["product"]["category"]["parent"], parent);
}

/// The whole name only, ignoring case and accents; archived ones too (last),
/// never another company's. Two brands may share a name: nothing refuses it.
#[sqlx::test(migrations = "../../migrations")]
async fn products_with_the_same_name_are_found_before_a_second_one_is_made(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let bia = owner_only(&app, "outra").await;
    simple_product(&app, &bia, "Água de Cheiro", 100).await;
    // More than a page of names that only contain it.
    for n in 0..31 {
        simple_product(&app, &ana, &format!("A água de cheiro {n}"), 100).await;
    }
    let old = simple_product(&app, &ana, "Água de cheiro", 100).await;
    let path = format!("/catalog/products/{}/archive", id_of(&old));
    act(&app, &ana, &path).await;
    let current = simple_product(&app, &ana, "AGUA DE CHEIRO", 100).await;

    let query = "/catalog/products-named?name=%20%C3%A1gua%20de%20cheiro%20";
    let found = expect(&get(&app, query, &ana).await, StatusCode::OK);

    let found: Vec<(String, bool)> = found
        .as_array()
        .unwrap()
        .iter()
        .map(|p| (id_of(p), p["archived"].as_bool().unwrap()))
        .collect();
    assert_eq!(found, [(id_of(&current), false), (id_of(&old), true)]);

    for bad in ["", "?name=", "?name=%20"] {
        let reply = get(&app, &format!("/catalog/products-named{bad}"), &ana).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{bad:?}");
    }
}
