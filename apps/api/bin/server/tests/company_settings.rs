//! `/company/settings` (migration 0029): everyone signed in to a company
//! reads its settings, defaults before anyone chose; only `settings.manage`
//! (owner, default manager, a custom role carrying it) changes them; values
//! other than 1 or 2 are refused without writing; one company never sees or
//! changes another's.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::catalog::{Shop, expect, id_of, patch, post, shop};
use support::client::Reply;
use support::team::{get, join};

const PATH: &str = "/company/settings";

async fn read(app: &Router, cookie: &str) -> Value {
    expect(&get(app, PATH, cookie).await, StatusCode::OK)
}

async fn choose(app: &Router, cookie: &str, units: Value) -> Reply {
    patch(app, cookie, PATH, json!({ "units_per_roll_label": units })).await
}

/// The settings of a company that sent no logo (`company_logo.rs` sends one).
fn units(value: i64) -> Value {
    json!({ "units_per_roll_label": value, "logo": null })
}

fn members(shop: &Shop) -> [&str; 4] {
    [&shop.owner, &shop.manager, &shop.operator, &shop.seller]
}

#[sqlx::test(migrations = "../../migrations")]
async fn every_member_reads_the_default_until_someone_chooses(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    for cookie in members(&acme) {
        assert_eq!(read(&app, cookie).await, units(1));
    }

    let chosen = expect(&choose(&app, &acme.manager, json!(2)).await, StatusCode::OK);

    assert_eq!(chosen, units(2));
    for cookie in members(&acme) {
        assert_eq!(read(&app, cookie).await, units(2));
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn changing_needs_settings_manage(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;

    for cookie in [&acme.operator, &acme.seller] {
        let refused = choose(&app, cookie, json!(2)).await;
        assert_eq!(refused.status, StatusCode::FORBIDDEN, "{}", refused.body);
        assert!(refused.body.contains("settings.manage"), "{}", refused.body);
    }
    assert_eq!(read(&app, &acme.seller).await, units(1));

    expect(&choose(&app, &acme.owner, json!(2)).await, StatusCode::OK);
    expect(&choose(&app, &acme.manager, json!(1)).await, StatusCode::OK);
    assert_eq!(read(&app, &acme.seller).await, units(1));
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_custom_role_can_carry_settings_manage(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let body = json!({ "name": "Etiquetas", "permissions": ["settings.manage"] });
    let role = id_of(&expect(
        &post(&app, &acme.owner, "/roles", body).await,
        StatusCode::CREATED,
    ));
    let (_, zoe) = join(&app, &acme.owner, "zoe@acme.test", &[&role]).await;

    let chosen = expect(&choose(&app, &zoe, json!(2)).await, StatusCode::OK);

    assert_eq!(chosen, units(2));
    assert_eq!(read(&app, &acme.owner).await, units(2));
}

#[sqlx::test(migrations = "../../migrations")]
async fn only_one_or_two_units_per_label(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    expect(&choose(&app, &acme.owner, json!(2)).await, StatusCode::OK);

    for bad in [
        json!(0),
        json!(3),
        json!(-1),
        json!(32768),
        json!("2"),
        json!(1.5),
    ] {
        let refused = choose(&app, &acme.manager, bad.clone()).await;
        assert_eq!(
            refused.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{bad}: {}",
            refused.body
        );
        assert!(
            refused.body.contains("units_per_roll_label"),
            "{bad}: {}",
            refused.body
        );
    }
    let three = choose(&app, &acme.manager, json!(3)).await;
    assert!(three.body.contains("expected 1 or 2"), "{}", three.body);
    assert_eq!(read(&app, &acme.seller).await, units(2), "a refusal wrote");
}

#[sqlx::test(migrations = "../../migrations")]
async fn an_empty_change_keeps_what_was_chosen(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let untouched = patch(&app, &acme.manager, PATH, json!({})).await;
    assert_eq!(expect(&untouched, StatusCode::OK), units(1));

    expect(&choose(&app, &acme.manager, json!(2)).await, StatusCode::OK);
    let kept = patch(&app, &acme.manager, PATH, json!({})).await;

    assert_eq!(expect(&kept, StatusCode::OK), units(2));
}

#[sqlx::test(migrations = "../../migrations")]
async fn one_company_never_sees_or_changes_another_companys(pool: PgPool) {
    let app = support::app(pool);
    let acme = shop(&app, "acme").await;
    let globex = shop(&app, "globex").await;

    expect(&choose(&app, &acme.manager, json!(2)).await, StatusCode::OK);
    assert_eq!(read(&app, &globex.seller).await, units(1));

    expect(&choose(&app, &globex.owner, json!(2)).await, StatusCode::OK);
    expect(&choose(&app, &globex.owner, json!(1)).await, StatusCode::OK);
    assert_eq!(read(&app, &acme.seller).await, units(2));
    assert_eq!(read(&app, &globex.seller).await, units(1));
}
