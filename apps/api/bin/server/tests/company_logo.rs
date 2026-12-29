//! `/company/logo` (migration 0037): `settings.manage` sends and removes the
//! company's logo; everyone signed in to the company gets its bytes, no one
//! else does; only a JPEG or PNG of at most 2 MB is one, and a refused file
//! leaves the logo that was there.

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

use support::catalog::{delete, expect, patch, shop};
use support::client::Reply;
use support::photos::{png, upload_to};
use support::team::get;

const SETTINGS: &str = "/company/settings";
const LOGO: &str = "/company/logo";
const TWO_MIB: usize = 2 * 1024 * 1024;

async fn send(app: &Router, cookie: &str, bytes: &[u8]) -> Reply {
    upload_to(app, cookie, LOGO, "file", bytes).await
}

async fn current(app: &Router, cookie: &str) -> Value {
    expect(&get(app, SETTINGS, cookie).await, StatusCode::OK)["logo"].clone()
}

fn url_of(logo: &Value) -> String {
    logo["url"].as_str().unwrap().to_owned()
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_sent_logo_reaches_everyone_in_the_company_and_no_one_else(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let globex = shop(&app, "globex").await;
    assert_eq!(current(&app, &acme.seller).await, Value::Null);

    let settings = expect(
        &send(&app, &acme.manager, &png(300, 120)).await,
        StatusCode::OK,
    );

    let logo = &settings["logo"];
    let url = url_of(logo);
    let id = logo["id"].as_str().unwrap();
    assert_eq!(
        *logo,
        json!({ "id": id, "url": format!("/company/logo/{id}"), "content_type": "image/png", "width": 300, "height": 120 })
    );
    for cookie in [&acme.owner, &acme.manager, &acme.operator, &acme.seller] {
        assert_eq!(current(&app, cookie).await, *logo);
        let served = get(&app, &url, cookie).await;
        assert_eq!(served.status, StatusCode::OK);
        assert_eq!(served.headers["content-type"], "image/png");
        assert_eq!(served.headers["cache-control"], "private, max-age=86400");
        assert_eq!(served.headers["x-content-type-options"], "nosniff");
        assert_eq!(served.body, String::from_utf8_lossy(&png(300, 120)));
    }
    assert_eq!(current(&app, &globex.owner).await, Value::Null);
    let elsewhere = get(&app, &url, &globex.owner).await;
    assert_eq!(elsewhere.status, StatusCode::NOT_FOUND);
    let signed_out = get(&app, &url, "").await;
    assert_eq!(signed_out.status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../migrations")]
async fn sending_and_removing_need_settings_manage(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    expect(&send(&app, &acme.owner, &png(3, 2)).await, StatusCode::OK);
    let before = current(&app, &acme.seller).await;

    for cookie in [&acme.operator, &acme.seller] {
        for refused in [
            send(&app, cookie, &png(9, 9)).await,
            delete(&app, cookie, LOGO).await,
        ] {
            assert_eq!(refused.status, StatusCode::FORBIDDEN, "{}", refused.body);
            assert!(refused.body.contains("settings.manage"), "{}", refused.body);
        }
    }

    assert_eq!(current(&app, &acme.seller).await, before);
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_logo_replaces_it_under_another_address(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let first = expect(&send(&app, &acme.owner, &png(3, 2)).await, StatusCode::OK);
    let second = expect(&send(&app, &acme.owner, &png(8, 5)).await, StatusCode::OK);
    let (old, new) = (url_of(&first["logo"]), url_of(&second["logo"]));

    assert_ne!(old, new, "a cached address must never mean another image");
    assert_eq!(second["logo"]["width"], 8);
    assert_eq!(
        get(&app, &old, &acme.seller).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(get(&app, &new, &acme.seller).await.status, StatusCode::OK);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_removed_logo_is_gone_and_removing_twice_is_fine(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let globex = shop(&app, "globex").await;
    let sent = expect(&send(&app, &acme.owner, &png(3, 2)).await, StatusCode::OK);
    expect(&send(&app, &globex.owner, &png(4, 4)).await, StatusCode::OK);

    for _ in 0..2 {
        let removed = delete(&app, &acme.manager, LOGO).await;
        assert_eq!(removed.status, StatusCode::NO_CONTENT, "{}", removed.body);
    }

    assert_eq!(current(&app, &acme.seller).await, Value::Null);
    let url = url_of(&sent["logo"]);
    assert_eq!(
        get(&app, &url, &acme.seller).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(current(&app, &globex.seller).await["width"], 4);
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_refused_file_says_why_and_keeps_the_logo(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    expect(&send(&app, &acme.owner, &png(3, 2)).await, StatusCode::OK);
    let before = current(&app, &acme.owner).await;
    let mut one_byte_over = png(3, 2);
    one_byte_over.resize(TWO_MIB + 1, 0);
    let mut over_the_body_limit = png(3, 2);
    over_the_body_limit.resize(TWO_MIB + 100 * 1024, 0);

    let refusals: [(&[u8], StatusCode, &str); 7] = [
        (&one_byte_over, StatusCode::PAYLOAD_TOO_LARGE, "2 MB"),
        (&over_the_body_limit, StatusCode::PAYLOAD_TOO_LARGE, "2 MB"),
        (
            b"RIFF\0\0\0\0WEBPVP8 ",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "JPEG or PNG",
        ),
        (b"<svg/>", StatusCode::UNSUPPORTED_MEDIA_TYPE, "JPEG or PNG"),
        (b"", StatusCode::UNPROCESSABLE_ENTITY, "got 0"),
        (
            &png(3, 2)[..8],
            StatusCode::UNPROCESSABLE_ENTITY,
            "image/png header",
        ),
        (
            &png(8_001, 2),
            StatusCode::UNPROCESSABLE_ENTITY,
            "8001x2 px",
        ),
    ];
    for (bytes, status, reason) in refusals {
        let refused = send(&app, &acme.owner, bytes).await;
        assert_eq!(refused.status, status, "{}", refused.body);
        assert!(refused.body.contains(reason), "{}", refused.body);
    }
    let wrong_field = upload_to(&app, &acme.owner, LOGO, "logo", &png(3, 2)).await;
    assert_eq!(wrong_field.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(wrong_field.body.contains("`file`"), "{}", wrong_field.body);

    assert_eq!(current(&app, &acme.owner).await, before);
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_mebibytes_exactly_is_accepted_and_the_other_settings_stay(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let two = json!({ "units_per_roll_label": 2 });
    expect(
        &patch(&app, &acme.owner, SETTINGS, two).await,
        StatusCode::OK,
    );
    let mut full = png(3, 2);
    full.resize(TWO_MIB, 0);

    let sent = expect(&send(&app, &acme.owner, &full).await, StatusCode::OK);

    assert_eq!(sent["units_per_roll_label"], 2);
    let one = json!({ "units_per_roll_label": 1 });
    let changed = expect(
        &patch(&app, &acme.owner, SETTINGS, one).await,
        StatusCode::OK,
    );
    assert_eq!(changed["logo"], sent["logo"]);
}
