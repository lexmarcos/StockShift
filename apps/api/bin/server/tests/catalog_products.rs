//! Products, variants, barcodes and price history through the real router.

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
    EAN_A, EAN_B, EAN_C, UPC_A, act, expect, id_of, owner_only, patch, perfume, post, shop,
    simple_product, variant,
};
use support::team::get;

const UNKNOWN_ID: &str = "00000000-0000-0000-0000-000000000000";

fn labels(product: &Value) -> Vec<Value> {
    let variants = product["variants"].as_array().unwrap();
    variants.iter().map(|v| v["label"].clone()).collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_product_is_created_with_its_variants_tags_and_barcodes(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;

    let product = perfume(&app, &ana).await;

    assert_eq!(product["name"], "Kaiak Aventura");
    assert_eq!(product["description"], "Amadeirado aromático");
    assert_eq!(product["archived"], false);
    assert_eq!(product["brand"], Value::Null);
    assert_eq!(labels(&product), [json!("100 ml"), json!("50 ml")]);
    let big = variant(&product, "100 ml");
    assert_eq!(big["barcodes"], json!([EAN_A]));
    assert_eq!(big["weight_grams"], 250);
    assert_eq!(big["sale_price_cents"], 15990);
    let tags: Vec<&Value> = product["tags"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| &t["name"])
        .collect();
    assert_eq!(tags, [&json!("Amadeirado"), &json!("Fresco")]);
    let shown = get(
        &app,
        &format!("/catalog/products/{}", id_of(&product)),
        &ana,
    )
    .await;
    assert_eq!(expect(&shown, StatusCode::OK), product);
}

#[sqlx::test(migrations = "../../migrations")]
async fn invalid_fields_are_422_naming_the_field(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let cases = [
        (
            json!({ "name": " ", "variants": [{ "sale_price_cents": 1 }] }),
            "name",
        ),
        (
            json!({ "name": "x".repeat(121), "variants": [{ "sale_price_cents": 1 }] }),
            "120",
        ),
        (
            json!({ "name": "X", "description": "d".repeat(2001), "variants": [{ "sale_price_cents": 1 }] }),
            "description",
        ),
        (json!({ "name": "X", "variants": [] }), "variants"),
        (
            json!({ "name": "X", "variants": [{ "sale_price_cents": -1 }] }),
            "sale_price_cents",
        ),
        (
            json!({ "name": "X", "variants": [{ "sale_price_cents": 1, "weight_grams": 0 }] }),
            "weight_grams",
        ),
        (
            json!({ "name": "X", "variants": [{ "sale_price_cents": 1, "barcodes": ["4006381333932"] }] }),
            "check digit",
        ),
        (
            json!({ "name": "X", "variants": [{ "sale_price_cents": 1, "barcodes": ["12345"] }] }),
            "8, 12, 13 or 14 digits",
        ),
        (
            json!({ "name": "X", "variants": [{ "sale_price_cents": 1 }, { "label": "B", "sale_price_cents": 1 }] }),
            "needs a label",
        ),
        (
            json!({ "name": "X", "variants": [{ "label": "A", "sale_price_cents": 1, "barcodes": [EAN_A] }, { "label": "B", "sale_price_cents": 1, "barcodes": [EAN_A] }] }),
            "listed more than once",
        ),
        (
            json!({ "name": "X", "variants": [{ "label": "M", "sale_price_cents": 1 }, { "label": "m", "sale_price_cents": 1 }] }),
            "is used twice",
        ),
        (
            json!({ "name": "X", "tags": [""], "variants": [{ "sale_price_cents": 1 }] }),
            "tags",
        ),
    ];
    for (body, mention) in cases {
        let reply = post(&app, &ana, "/catalog/products", body.clone()).await;
        expect(&reply, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(reply.body.contains(mention), "{body}: {}", reply.body);
    }
    let listed = expect(&get(&app, "/catalog/products", &ana).await, StatusCode::OK);
    assert_eq!(listed["items"], json!([]), "nothing was half-created");
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_barcode_belongs_to_one_variant_per_company(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let eve = owner_only(&app, "globex").await;
    perfume(&app, &ana).await;

    let body = json!({ "name": "Outro", "variants": [{ "sale_price_cents": 1, "barcodes": [EAN_B, EAN_A] }] });
    let taken = post(&app, &ana, "/catalog/products", body.clone()).await;
    expect(&taken, StatusCode::CONFLICT);
    assert!(
        taken.body.contains(EAN_A) && taken.body.contains("Kaiak Aventura"),
        "{}",
        taken.body
    );
    let other = simple_product(&app, &ana, "Sabonete", 100).await;
    let other_variant = format!("/catalog/variants/{}", id_of(&other["variants"][0]));
    let stolen = patch(&app, &ana, &other_variant, json!({ "barcodes": [EAN_A] })).await;
    expect(&stolen, StatusCode::CONFLICT);
    assert!(stolen.body.contains("Kaiak Aventura"), "{}", stolen.body);

    expect(
        &post(&app, &eve, "/catalog/products", body).await,
        StatusCode::CREATED,
    );
}

/// The scanner reports a UPC-A as 12 digits even when it was printed as a
/// 13-digit EAN with a leading 0: both spellings are one barcode.
#[sqlx::test(migrations = "../../migrations")]
async fn a_upc_and_its_ean_spelling_are_one_barcode(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let body = json!({ "name": "Desodorante", "variants": [{ "sale_price_cents": 1, "barcodes": [UPC_A] }] });
    let product = expect(
        &post(&app, &ana, "/catalog/products", body).await,
        StatusCode::CREATED,
    );
    let ean = format!("0{UPC_A}");

    let body =
        json!({ "name": "Outro", "variants": [{ "sale_price_cents": 1, "barcodes": [ean] }] });
    let taken = post(&app, &ana, "/catalog/products", body).await;
    expect(&taken, StatusCode::CONFLICT);
    assert!(taken.body.contains("Desodorante"), "{}", taken.body);
    for code in [UPC_A, ean.as_str()] {
        let found = expect(
            &get(&app, &format!("/catalog/barcodes/{code}"), &ana).await,
            StatusCode::OK,
        );
        assert_eq!(
            found["variant"]["id"], product["variants"][0]["id"],
            "{code}"
        );
        let listed = expect(
            &get(&app, &format!("/catalog/products?search={code}"), &ana).await,
            StatusCode::OK,
        );
        assert_eq!(listed["items"][0]["id"], product["id"], "{code}");
    }
    assert_eq!(
        product["variants"][0]["barcodes"],
        json!([UPC_A]),
        "returned as saved"
    );
    let both = json!({ "barcodes": [UPC_A, ean] });
    let path = format!("/catalog/variants/{}", id_of(&product["variants"][0]));
    expect(
        &patch(&app, &ana, &path, both).await,
        StatusCode::UNPROCESSABLE_ENTITY,
    );
    let respelled = expect(
        &patch(&app, &ana, &path, json!({ "barcodes": [ean] })).await,
        StatusCode::OK,
    );
    assert_eq!(respelled["barcodes"], json!([ean]));
}

#[sqlx::test(migrations = "../../migrations")]
async fn variant_barcodes_and_fields_are_replaced_by_patch(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = perfume(&app, &ana).await;
    let path = format!("/catalog/variants/{}", id_of(variant(&product, "100 ml")));

    let body = json!({ "barcodes": [UPC_A, EAN_A, EAN_C], "weight_grams": null, "label": "100ml" });
    let updated = expect(&patch(&app, &ana, &path, body).await, StatusCode::OK);
    assert_eq!(updated["barcodes"], json!([UPC_A, EAN_A, EAN_C]));
    assert_eq!(updated["weight_grams"], Value::Null);
    assert_eq!(updated["label"], "100ml");
    let kept = expect(
        &patch(&app, &ana, &path, json!({ "barcodes": [EAN_C] })).await,
        StatusCode::OK,
    );
    assert_eq!(kept["barcodes"], json!([EAN_C]));
    assert_eq!(kept["label"], "100ml", "absent fields are kept");
    let twice = patch(&app, &ana, &path, json!({ "barcodes": [EAN_C, EAN_C] })).await;
    expect(&twice, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test(migrations = "../../migrations")]
async fn labels_are_required_and_distinct_once_a_product_has_two_variants(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = simple_product(&app, &ana, "Sabonete", 500).await;
    let variants_path = format!("/catalog/products/{}/variants", id_of(&product));
    let only = format!("/catalog/variants/{}", id_of(&product["variants"][0]));

    let second = json!({ "label": "Lavanda", "sale_price_cents": 500 });
    let refused = post(&app, &ana, &variants_path, second.clone()).await;
    expect(&refused, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        refused.body.contains("label the existing variant first"),
        "{}",
        refused.body
    );
    expect(
        &patch(&app, &ana, &only, json!({ "label": "Erva-doce" })).await,
        StatusCode::OK,
    );
    expect(
        &post(&app, &ana, &variants_path, second).await,
        StatusCode::CREATED,
    );

    let clash = post(
        &app,
        &ana,
        &variants_path,
        json!({ "label": "LAVANDA", "sale_price_cents": 1 }),
    )
    .await;
    expect(&clash, StatusCode::CONFLICT);
    let cleared = patch(&app, &ana, &only, json!({ "label": null })).await;
    expect(&cleared, StatusCode::UNPROCESSABLE_ENTITY);
    let shown = expect(
        &get(
            &app,
            &format!("/catalog/products/{}", id_of(&product)),
            &ana,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(labels(&shown), [json!("Erva-doce"), json!("Lavanda")]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_last_active_variant_cannot_be_archived(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = perfume(&app, &ana).await;
    let big = format!("/catalog/variants/{}", id_of(variant(&product, "100 ml")));
    let small = format!("/catalog/variants/{}", id_of(variant(&product, "50 ml")));

    let archived = expect(
        &act(&app, &ana, &format!("{small}/archive")).await,
        StatusCode::OK,
    );
    assert_eq!(archived["archived"], true);
    let last = act(&app, &ana, &format!("{big}/archive")).await;
    expect(&last, StatusCode::CONFLICT);
    assert!(
        last.body.contains("at least one active variant"),
        "{}",
        last.body
    );

    let shown = expect(
        &get(
            &app,
            &format!("/catalog/products/{}", id_of(&product)),
            &ana,
        )
        .await,
        StatusCode::OK,
    );
    assert_eq!(
        labels(&shown),
        [json!("100 ml"), json!("50 ml")],
        "active first"
    );
    assert_eq!(shown["variants"][1]["archived"], true);
    // A new active variant may reuse an archived one's label, which then
    // can't come back while the label is taken.
    let variants_path = format!("/catalog/products/{}/variants", id_of(&product));
    expect(
        &post(
            &app,
            &ana,
            &variants_path,
            json!({ "label": "50 ML", "sale_price_cents": 1 }),
        )
        .await,
        StatusCode::CREATED,
    );
    expect(
        &act(&app, &ana, &format!("{small}/unarchive")).await,
        StatusCode::CONFLICT,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn products_are_edited_archived_and_unarchived(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let product = perfume(&app, &ana).await;
    let path = format!("/catalog/products/{}", id_of(&product));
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
    let sub = json!({ "name": "Masculino", "parent_id": category["id"] });
    let sub = expect(
        &post(&app, &ana, "/catalog/categories", sub).await,
        StatusCode::CREATED,
    );

    let body = json!({ "name": "Kaiak", "description": null, "brand_id": brand["id"], "category_id": sub["id"] });
    let edited = expect(&patch(&app, &ana, &path, body).await, StatusCode::OK);
    assert_eq!(edited["name"], "Kaiak");
    assert_eq!(edited["description"], Value::Null);
    assert_eq!(
        edited["brand"],
        json!({ "id": brand["id"], "name": "Natura" })
    );
    let parent = json!({ "id": category["id"], "name": "Perfumes" });
    assert_eq!(
        edited["category"],
        json!({ "id": sub["id"], "name": "Masculino", "parent": parent })
    );
    assert_eq!(edited["tags"], product["tags"], "absent tags are kept");

    let archived = expect(
        &act(&app, &ana, &format!("{path}/archive")).await,
        StatusCode::OK,
    );
    assert_eq!(archived["archived"], true);
    let back = expect(
        &act(&app, &ana, &format!("{path}/unarchive")).await,
        StatusCode::OK,
    );
    assert_eq!(back["archived"], false);
    let unknown = format!("/catalog/products/{UNKNOWN_ID}");
    expect(
        &patch(&app, &ana, &unknown, json!({ "name": "X" })).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &act(&app, &ana, &format!("{unknown}/archive")).await,
        StatusCode::NOT_FOUND,
    );
    let foreign = json!({ "brand_id": UNKNOWN_ID });
    expect(
        &patch(&app, &ana, &path, foreign).await,
        StatusCode::NOT_FOUND,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn every_price_set_is_in_the_history_with_who_set_it(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let product = simple_product(&app, &acme.owner, "Sabonete", 500).await;
    let path = format!("/catalog/variants/{}", id_of(&product["variants"][0]));

    expect(
        &patch(
            &app,
            &acme.manager,
            &path,
            json!({ "sale_price_cents": 650 }),
        )
        .await,
        StatusCode::OK,
    );
    expect(
        &patch(&app, &acme.operator, &path, json!({ "label": "Erva-doce" })).await,
        StatusCode::OK,
    );
    expect(
        &patch(
            &app,
            &acme.operator,
            &path,
            json!({ "sale_price_cents": 650 }),
        )
        .await,
        StatusCode::OK,
    );

    let history = expect(
        &get(&app, &format!("{path}/prices"), &acme.seller).await,
        StatusCode::OK,
    );
    let entries: Vec<(i64, &str)> = history
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            (
                e["sale_price_cents"].as_i64().unwrap(),
                e["changed_by"]["display_name"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        entries,
        [(650, "Member"), (500, "Ana")],
        "newest first; unchanged prices add nothing"
    );
    let unknown = get(
        &app,
        &format!("/catalog/variants/{UNKNOWN_ID}/prices"),
        &acme.owner,
    )
    .await;
    expect(&unknown, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_companys_products_and_variants_are_404(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner_only(&app, "acme").await;
    let eve = owner_only(&app, "globex").await;
    let product = perfume(&app, &ana).await;
    let product_path = format!("/catalog/products/{}", id_of(&product));
    let variant_path = format!("/catalog/variants/{}", id_of(variant(&product, "50 ml")));

    expect(&get(&app, &product_path, &eve).await, StatusCode::NOT_FOUND);
    expect(
        &patch(&app, &eve, &product_path, json!({ "name": "Mine" })).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &act(&app, &eve, &format!("{product_path}/archive")).await,
        StatusCode::NOT_FOUND,
    );
    let new_variant = json!({ "label": "X", "sale_price_cents": 1 });
    expect(
        &post(&app, &eve, &format!("{product_path}/variants"), new_variant).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &patch(&app, &eve, &variant_path, json!({ "sale_price_cents": 1 })).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &act(&app, &eve, &format!("{variant_path}/archive")).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &get(&app, &format!("{variant_path}/prices"), &eve).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &get(&app, &format!("/catalog/barcodes/{EAN_A}"), &eve).await,
        StatusCode::NOT_FOUND,
    );
    let listed = expect(&get(&app, "/catalog/products", &eve).await, StatusCode::OK);
    assert_eq!(listed["items"], json!([]));
}

#[sqlx::test(migrations = "../../migrations")]
async fn sellers_cannot_write_products(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let product = perfume(&app, &acme.operator).await;
    let product_path = format!("/catalog/products/{}", id_of(&product));
    let variant_path = format!("/catalog/variants/{}", id_of(variant(&product, "50 ml")));

    let writes = [
        post(
            &app,
            &acme.seller,
            "/catalog/products",
            json!({ "name": "X", "variants": [] }),
        )
        .await,
        patch(&app, &acme.seller, &product_path, json!({ "name": "X" })).await,
        act(&app, &acme.seller, &format!("{product_path}/archive")).await,
        patch(
            &app,
            &acme.seller,
            &variant_path,
            json!({ "sale_price_cents": 1 }),
        )
        .await,
        act(&app, &acme.seller, &format!("{variant_path}/archive")).await,
    ];
    for reply in writes {
        expect(&reply, StatusCode::FORBIDDEN);
        assert!(reply.body.contains("catalog.manage"), "{}", reply.body);
    }
    expect(
        &get(&app, &product_path, &acme.seller).await,
        StatusCode::OK,
    );
}
