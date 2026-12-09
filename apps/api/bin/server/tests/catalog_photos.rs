//! Product photos: upload (content sniffed, 5 MB, 8 per product), serving
//! to the owning company only, ordering, and deletion of row and file.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::sync::Arc;
use std::sync::atomic::Ordering;

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{delete, expect, id_of, owner_only, patch, post, shop, simple_product};
use support::photos::{MemoryPhotoStorage, app_with_storage, png, upload};
use support::team::get;

const FIVE_MIB: usize = 5 * 1024 * 1024;

struct Setup {
    app: Router,
    storage: Arc<MemoryPhotoStorage>,
    owner: String,
    product_id: String,
}

async fn setup(pool: PgPool) -> Setup {
    let storage = Arc::new(MemoryPhotoStorage::default());
    let app = app_with_storage(pool, storage.clone());
    let owner = owner_only(&app, "acme").await;
    let product_id = id_of(&simple_product(&app, &owner, "Kaiak", 100).await);
    Setup {
        app,
        storage,
        owner,
        product_id,
    }
}

async fn photo_count(app: &Router, cookie: &str, product_id: &str) -> usize {
    let product = expect(
        &get(app, &format!("/catalog/products/{product_id}"), cookie).await,
        StatusCode::OK,
    );
    product["photos"].as_array().unwrap().len()
}

#[sqlx::test(migrations = "../../migrations")]
async fn an_uploaded_photo_is_served_to_its_company_only(pool: PgPool) {
    let storage = Arc::new(MemoryPhotoStorage::default());
    let app = app_with_storage(pool, storage.clone());
    let acme = shop(&app, "acme").await;
    let eve = owner_only(&app, "globex").await;
    let product = simple_product(&app, &acme.operator, "Kaiak", 100).await;

    let photo = expect(
        &upload(
            &app,
            &acme.operator,
            &id_of(&product),
            "file",
            &png(640, 480),
        )
        .await,
        StatusCode::CREATED,
    );
    let id = id_of(&photo);
    let expected = json!({ "id": id, "url": format!("/catalog/photos/{id}"), "content_type": "image/png", "width": 640, "height": 480 });
    assert_eq!(photo, expected);

    let served = get(&app, &format!("/catalog/photos/{id}"), &acme.seller).await;
    assert_eq!(served.status, StatusCode::OK);
    assert_eq!(served.headers["content-type"], "image/png");
    assert_eq!(served.headers["cache-control"], "private, max-age=86400");
    assert_eq!(served.headers["x-content-type-options"], "nosniff");
    assert_eq!(
        served.body.as_bytes(),
        String::from_utf8_lossy(&png(640, 480)).as_bytes()
    );
    expect(
        &get(&app, &format!("/catalog/photos/{id}"), &eve).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &delete(&app, &eve, &format!("/catalog/photos/{id}")).await,
        StatusCode::NOT_FOUND,
    );
    expect(
        &upload(&app, &eve, &id_of(&product), "file", &png(1, 1)).await,
        StatusCode::NOT_FOUND,
    );
    let refused = upload(&app, &acme.seller, &id_of(&product), "file", &png(1, 1)).await;
    expect(&refused, StatusCode::FORBIDDEN);
    assert_eq!(storage.file_count(), 1, "refused uploads store nothing");
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_type_comes_from_the_bytes_and_bad_uploads_are_rejected(pool: PgPool) {
    let s = setup(pool).await;

    let gif = upload(
        &s.app,
        &s.owner,
        &s.product_id,
        "file",
        b"GIF89a\x01\x00\x01\x00",
    )
    .await;
    expect(&gif, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(gif.body.contains("JPEG, PNG or WebP"), "{}", gif.body);
    let wrong_field = upload(&s.app, &s.owner, &s.product_id, "photo", &png(1, 1)).await;
    expect(&wrong_field, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(wrong_field.body.contains("`file`"), "{}", wrong_field.body);
    let not_multipart = post(
        &s.app,
        &s.owner,
        &format!("/catalog/products/{}/photos", s.product_id),
        json!({}),
    )
    .await;
    expect(&not_multipart, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        not_multipart.headers["content-type"],
        "application/problem+json"
    );
    assert_eq!(s.storage.file_count(), 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn files_up_to_exactly_five_mebibytes_are_accepted(pool: PgPool) {
    let s = setup(pool).await;
    let mut file = png(10, 10);
    file.resize(FIVE_MIB, 0);

    expect(
        &upload(&s.app, &s.owner, &s.product_id, "file", &file).await,
        StatusCode::CREATED,
    );
    file.push(0);
    let one_more = upload(&s.app, &s.owner, &s.product_id, "file", &file).await;
    expect(&one_more, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(one_more.headers["content-type"], "application/problem+json");
    file.resize(FIVE_MIB + 200 * 1024, 0);
    let over_body_limit = upload(&s.app, &s.owner, &s.product_id, "file", &file).await;
    expect(&over_body_limit, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(s.storage.file_count(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_product_holds_at_most_eight_photos(pool: PgPool) {
    let s = setup(pool).await;
    for side in 1..=8 {
        expect(
            &upload(&s.app, &s.owner, &s.product_id, "file", &png(side, side)).await,
            StatusCode::CREATED,
        );
    }

    let ninth = upload(&s.app, &s.owner, &s.product_id, "file", &png(9, 9)).await;
    expect(&ninth, StatusCode::CONFLICT);
    assert!(ninth.body.contains("at most 8"), "{}", ninth.body);
    assert_eq!(
        s.storage.file_count(),
        8,
        "the refused file was never written"
    );
    let product = expect(
        &get(
            &s.app,
            &format!("/catalog/products/{}", s.product_id),
            &s.owner,
        )
        .await,
        StatusCode::OK,
    );
    let freed = id_of(&product["photos"][3]);
    expect(
        &delete(&s.app, &s.owner, &format!("/catalog/photos/{freed}")).await,
        StatusCode::NO_CONTENT,
    );
    expect(
        &upload(&s.app, &s.owner, &s.product_id, "file", &png(9, 9)).await,
        StatusCode::CREATED,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn photos_are_reordered_and_the_first_is_the_cover(pool: PgPool) {
    let s = setup(pool).await;
    let mut ids = Vec::new();
    for side in 1..=3 {
        let photo = expect(
            &upload(&s.app, &s.owner, &s.product_id, "file", &png(side, side)).await,
            StatusCode::CREATED,
        );
        ids.push(photo["id"].clone());
    }
    let order_path = format!("/catalog/products/{}/photos/order", s.product_id);

    let reversed: Vec<Value> = ids.iter().rev().cloned().collect();
    let ordered = expect(
        &patch(
            &s.app,
            &s.owner,
            &order_path,
            json!({ "photo_ids": reversed }),
        )
        .await,
        StatusCode::OK,
    );
    let got: Vec<Value> = ordered
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].clone())
        .collect();
    assert_eq!(got, reversed);
    let listed = expect(
        &get(&s.app, "/catalog/products", &s.owner).await,
        StatusCode::OK,
    );
    assert_eq!(listed["items"][0]["cover_photo"]["id"], reversed[0]);

    let partial = json!({ "photo_ids": [ids[0], ids[1]] });
    expect(
        &patch(&s.app, &s.owner, &order_path, partial).await,
        StatusCode::UNPROCESSABLE_ENTITY,
    );
    let repeated = json!({ "photo_ids": [ids[0], ids[0], ids[1]] });
    expect(
        &patch(&s.app, &s.owner, &order_path, repeated).await,
        StatusCode::UNPROCESSABLE_ENTITY,
    );
    let other = id_of(&simple_product(&s.app, &s.owner, "Outro", 1).await);
    let foreign = json!({ "photo_ids": ids });
    let wrong_product = patch(
        &s.app,
        &s.owner,
        &format!("/catalog/products/{other}/photos/order"),
        foreign,
    )
    .await;
    expect(&wrong_product, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test(migrations = "../../migrations")]
async fn deleting_a_photo_removes_the_row_and_the_file(pool: PgPool) {
    let s = setup(pool).await;
    let photo = expect(
        &upload(&s.app, &s.owner, &s.product_id, "file", &png(2, 2)).await,
        StatusCode::CREATED,
    );
    let path = format!("/catalog/photos/{}", id_of(&photo));

    expect(
        &delete(&s.app, &s.owner, &path).await,
        StatusCode::NO_CONTENT,
    );

    assert_eq!(s.storage.file_count(), 0);
    expect(&get(&s.app, &path, &s.owner).await, StatusCode::NOT_FOUND);
    expect(
        &delete(&s.app, &s.owner, &path).await,
        StatusCode::NOT_FOUND,
    );
}

/// Storage failures never leave a row pointing at a missing file: a failed
/// write stores no row; a failed file delete still removes the row (the
/// orphan file is only wasted space).
#[sqlx::test(migrations = "../../migrations")]
async fn storage_failures_never_leave_a_row_without_its_file(pool: PgPool) {
    let s = setup(pool).await;
    s.storage.fail_put.store(true, Ordering::SeqCst);
    let failed = upload(&s.app, &s.owner, &s.product_id, "file", &png(2, 2)).await;
    expect(&failed, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(photo_count(&s.app, &s.owner, &s.product_id).await, 0);

    s.storage.fail_put.store(false, Ordering::SeqCst);
    let photo = expect(
        &upload(&s.app, &s.owner, &s.product_id, "file", &png(2, 2)).await,
        StatusCode::CREATED,
    );
    s.storage.fail_delete.store(true, Ordering::SeqCst);
    expect(
        &delete(
            &s.app,
            &s.owner,
            &format!("/catalog/photos/{}", id_of(&photo)),
        )
        .await,
        StatusCode::NO_CONTENT,
    );
    assert_eq!(photo_count(&s.app, &s.owner, &s.product_id).await, 0);
    assert_eq!(
        s.storage.file_count(),
        1,
        "the orphan file stays; the row is gone"
    );
}
