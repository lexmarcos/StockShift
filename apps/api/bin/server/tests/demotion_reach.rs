//! Lowering a user's permissions through the API (migration 0008): role
//! changes and role edits reach only users strictly below the actor, so a
//! manager can no longer strip a peer and then reset them.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use axum::Router;
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::client::{Reply, me, signup};
use support::team::{call, join, system_role};

async fn patch(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::PATCH, path, cookie, Some(body)).await
}

async fn reset(app: &Router, cookie: &str, user_id: &str) -> Reply {
    let path = format!("/users/{user_id}/password-reset");
    call(app, Method::POST, &path, cookie, Some(json!({}))).await
}

async fn new_role(app: &Router, cookie: &str, name: &str, permissions: Value) -> String {
    let body = json!({ "name": name, "permissions": permissions });
    let created = call(app, Method::POST, "/roles", cookie, Some(body)).await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    created
        .json()
        .pointer("/id")
        .and_then(Value::as_str)
        .unwrap()
        .to_owned()
}

fn assert_status(reply: &Reply, expected: StatusCode, what: &str) {
    assert_eq!(reply.status, expected, "{what}: {}", reply.body);
}

/// The default manager role's permissions (catalog.manage joined in 0009,
/// stock.manage and stores.manage in 0012, costs.view and sales.* in 0019,
/// settings.manage in 0029, reports.view in 0034).
fn manager_permissions() -> Value {
    json!([
        "catalog.manage",
        "costs.view",
        "reports.view",
        "sales.cancel",
        "sales.create",
        "settings.manage",
        "stock.manage",
        "stores.manage",
        "users.manage"
    ])
}

async fn permissions(app: &Router, cookie: &str) -> Value {
    let reply = me(app, cookie).await;
    assert_status(&reply, StatusCode::OK, "the target's session ended");
    reply.json().pointer("/permissions").unwrap().clone()
}

/// The exact takeover: step 1 (strip, or swap down to seller) is a 403 that
/// changes nothing, and step 2 (reset) stays a 403.
#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_cannot_demote_a_peer_and_then_reset_them(pool: PgPool) {
    let app = support::app(pool);
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let manager = system_role(&app, &ana, "manager").await;
    let seller = system_role(&app, &ana, "seller").await;
    let (_, max) = join(&app, &ana, "max@acme.test", &[&manager]).await;
    let (mia_id, mia) = join(&app, &ana, "mia@acme.test", &[&manager]).await;
    let path = format!("/users/{mia_id}");

    for role_ids in [json!([]), json!([seller])] {
        let demoted = patch(&app, &max, &path, json!({ "role_ids": role_ids })).await;
        assert_status(&demoted, StatusCode::FORBIDDEN, "demote a peer");
        assert_eq!(permissions(&app, &mia).await, manager_permissions());
    }
    let roles = call(&app, Method::GET, &path, &ana, None).await.json();
    assert_eq!(roles["roles"].as_array().unwrap().len(), 1, "{roles}");
    assert_status(
        &reset(&app, &max, &mia_id).await,
        StatusCode::FORBIDDEN,
        "reset",
    );
}

/// Same takeover through a role edit: an admin strips a permission from the
/// role a peer admin holds it through, which would leave the peer below.
#[sqlx::test(migrations = "../../migrations")]
async fn a_peer_cannot_be_demoted_through_their_role(pool: PgPool) {
    let app = support::app(pool);
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let catalog = json!(["roles.manage", "users.manage"]);
    let mine = new_role(&app, &ana, "Admin", catalog.clone()).await;
    let theirs = new_role(&app, &ana, "Admin 2", catalog.clone()).await;
    let (_, zed) = join(&app, &ana, "zed@acme.test", &[&mine]).await;
    let (mia_id, mia) = join(&app, &ana, "mia@acme.test", &[&theirs]).await;

    let body = json!({ "permissions": ["users.manage"] });
    let stripped = patch(&app, &zed, &format!("/roles/{theirs}"), body).await;

    assert_status(&stripped, StatusCode::FORBIDDEN, "strip a peer's role");
    assert_eq!(permissions(&app, &mia).await, catalog);
    assert_status(
        &reset(&app, &zed, &mia_id).await,
        StatusCode::FORBIDDEN,
        "reset",
    );
}

/// Users strictly below are still managed as before, swaps included: the
/// removal is judged on the target before the request, not after its own
/// additions (a seller swapped to the manager role, a role's permission
/// swapped for another).
#[sqlx::test(migrations = "../../migrations")]
async fn users_strictly_below_are_still_demoted_promoted_and_reset(pool: PgPool) {
    let app = support::app(pool);
    let ana = signup(&app, "ana@acme.test").await.session_cookie();
    let manager = system_role(&app, &ana, "manager").await;
    let seller = system_role(&app, &ana, "seller").await;
    // The whole catalog, so Admin stays strictly above the manager role
    // (catalog.manage + users.manage since 0009, + stock.manage and
    // stores.manage since 0012, + costs.view and sales.* since 0019,
    // + settings.manage since 0029, + reports.view since 0034) and may edit it.
    let everything = json!([
        "catalog.manage",
        "costs.view",
        "reports.view",
        "roles.manage",
        "sales.cancel",
        "sales.create",
        "settings.manage",
        "stock.manage",
        "stores.manage",
        "users.manage"
    ]);
    let admin = new_role(&app, &ana, "Admin", everything).await;
    let (_, max) = join(&app, &ana, "max@acme.test", &[&manager]).await;
    let (_, zed) = join(&app, &ana, "zed@acme.test", &[&admin]).await;
    let (sam_id, _) = join(&app, &ana, "sam@acme.test", &[&seller]).await;
    let (sue_id, sue) = join(&app, &ana, "sue@acme.test", &[&seller]).await;
    let path = format!("/users/{sam_id}");

    let cleared = patch(&app, &max, &path, json!({ "role_ids": [] })).await;
    assert_status(&cleared, StatusCode::OK, "demote a user below");
    assert_status(&reset(&app, &max, &sam_id).await, StatusCode::OK, "reset");
    let swap = json!({ "role_ids": [manager] });
    let promoted = patch(&app, &max, &format!("/users/{sue_id}"), swap).await;
    assert_status(&promoted, StatusCode::OK, "swap a seller to manager");
    assert_eq!(permissions(&app, &sue).await, manager_permissions());

    let edited = patch(
        &app,
        &zed,
        &format!("/roles/{manager}"),
        json!({ "permissions": ["catalog.manage", "roles.manage"] }),
    )
    .await;
    assert_status(&edited, StatusCode::OK, "swap a lesser role's permission");
    assert_eq!(
        permissions(&app, &sue).await,
        json!(["catalog.manage", "roles.manage"])
    );
}
