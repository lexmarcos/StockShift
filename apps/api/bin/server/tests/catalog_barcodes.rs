//! Barcodes through the real router: one barcode per variant and company,
//! in any spelling (GTIN-14), replaced as a set by PATCH.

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
    EAN_A, EAN_B, EAN_C, UPC_A, expect, id_of, owner_only, patch, perfume, post, simple_product,
    variant,
};
use support::team::get;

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
