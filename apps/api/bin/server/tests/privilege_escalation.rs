//! No privilege escalation through the management API: a manager only
//! grants, revokes or edits what they hold, only manages users who don't
//! outrank them, and only an owner touches the owner role. Every path is
//! refused with 403 and changes nothing.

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
use support::team::{call, create_user, get, join, my_id, system_role};

struct Company {
    ana: String,
    owner_role: String,
    manager_role: String,
    seller_role: String,
    /// A custom role carrying roles.manage, which the manager doesn't hold.
    editor_role: String,
    /// Holds the default manager role: users.manage only.
    max: String,
}

async fn company(app: &Router) -> Company {
    let ana = signup(app, "ana@acme.test").await.session_cookie();
    let body = json!({ "name": "Editor", "permissions": ["roles.manage"] });
    let editor = call(app, Method::POST, "/roles", &ana, Some(body))
        .await
        .json();
    let manager_role = system_role(app, &ana, "manager").await;
    let (_, max) = join(app, &ana, "max@acme.test", &[&manager_role]).await;
    Company {
        owner_role: system_role(app, &ana, "owner").await,
        seller_role: system_role(app, &ana, "seller").await,
        editor_role: editor
            .pointer("/id")
            .and_then(Value::as_str)
            .unwrap()
            .to_owned(),
        manager_role,
        max,
        ana,
    }
}

fn assert_refused(reply: &Reply, what: &str) {
    assert_eq!(
        reply.status,
        StatusCode::FORBIDDEN,
        "{what}: {}",
        reply.body
    );
}

async fn patch(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::PATCH, path, cookie, Some(body)).await
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_cannot_hand_out_more_than_they_hold(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;

    let as_owner = create_user(&app, &acme.max, "o@acme.test", &[&acme.owner_role]).await;
    let as_editor = create_user(&app, &acme.max, "e@acme.test", &[&acme.editor_role]).await;
    let as_seller = create_user(&app, &acme.max, "s@acme.test", &[&acme.seller_role]).await;
    let as_peer = create_user(&app, &acme.max, "m@acme.test", &[&acme.manager_role]).await;

    assert_refused(&as_owner, "create an owner");
    assert_refused(&as_editor, "create a role editor");
    assert_eq!(as_seller.status, StatusCode::CREATED, "{}", as_seller.body);
    assert_eq!(as_peer.status, StatusCode::CREATED, "{}", as_peer.body);
    let emails = get(&app, "/users", &acme.ana).await.body;
    assert!(
        !emails.contains("o@acme.test") && !emails.contains("e@acme.test"),
        "{emails}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_cannot_promote_anyone_or_themselves(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;
    let (sam_id, sam) = join(&app, &acme.ana, "sam@acme.test", &[&acme.seller_role]).await;
    let sam_path = format!("/users/{sam_id}");

    for role in [&acme.owner_role, &acme.editor_role] {
        let promoted = patch(&app, &acme.max, &sam_path, json!({ "role_ids": [role] })).await;
        assert_refused(&promoted, "promote a seller");
    }
    assert_eq!(
        me(&app, &sam).await.json()["permissions"],
        json!(["sales.create"])
    );
    // Self-promotion is a 409 before it gets anywhere (own roles are off limits).
    let max_path = format!("/users/{}", my_id(&app, &acme.max).await);
    let selfish = patch(
        &app,
        &acme.max,
        &max_path,
        json!({ "role_ids": [acme.owner_role] }),
    )
    .await;
    assert_eq!(selfish.status, StatusCode::CONFLICT, "{}", selfish.body);
    assert_eq!(
        me(&app, &acme.max).await.json()["permissions"],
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
    );
}

/// A reset would hand the manager the owner's account; disabling, renaming
/// or re-roling an owner is the owner's business too.
#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_cannot_touch_an_owner(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;
    let ana_id = my_id(&app, &acme.ana).await;
    let path = format!("/users/{ana_id}");

    let attempts = [
        call(
            &app,
            Method::POST,
            &format!("{path}/password-reset"),
            &acme.max,
            Some(json!({})),
        )
        .await,
        call(
            &app,
            Method::POST,
            &format!("{path}/disable"),
            &acme.max,
            Some(json!({})),
        )
        .await,
        patch(&app, &acme.max, &path, json!({ "display_name": "Hacked" })).await,
        patch(
            &app,
            &acme.max,
            &path,
            json!({ "role_ids": [acme.seller_role] }),
        )
        .await,
    ];

    for (index, reply) in attempts.iter().enumerate() {
        assert_refused(reply, &format!("attempt {index}"));
        assert!(!reply.body.contains("temporary_password"), "{}", reply.body);
    }
    let ana = me(&app, &acme.ana).await;
    assert_eq!(ana.status, StatusCode::OK, "the owner's session ended");
    assert_eq!(ana.json()["display_name"], "Ana");
    assert_eq!(
        ana.json()["permissions"],
        json!([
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
        ])
    );
}

/// A user holding more than the manager (here roles.manage) is out of reach
/// too, even without being an owner.
#[sqlx::test(migrations = "../../migrations")]
async fn a_manager_cannot_touch_someone_who_holds_more(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;
    let (eve_id, eve) = join(&app, &acme.ana, "eve@acme.test", &[&acme.editor_role]).await;
    let path = format!("/users/{eve_id}");

    let reset = call(
        &app,
        Method::POST,
        &format!("{path}/password-reset"),
        &acme.max,
        Some(json!({})),
    )
    .await;
    let stripped = patch(&app, &acme.max, &path, json!({ "role_ids": [] })).await;

    assert_refused(&reset, "reset a role editor's password");
    assert_refused(&stripped, "revoke a role the manager doesn't hold");
    assert_eq!(
        me(&app, &eve).await.json()["permissions"],
        json!(["roles.manage"])
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_role_editor_cannot_put_more_into_roles_than_they_hold(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;
    let (_, eve) = join(&app, &acme.ana, "eve@acme.test", &[&acme.editor_role]).await;
    let new_role = |permissions: Value| json!({ "name": "Mine", "permissions": permissions });

    let created_beyond = call(
        &app,
        Method::POST,
        "/roles",
        &eve,
        Some(new_role(json!(["users.manage"]))),
    )
    .await;
    let grown_own = patch(
        &app,
        &eve,
        &format!("/roles/{}", acme.editor_role),
        json!({ "permissions": ["roles.manage", "users.manage"] }),
    )
    .await;
    let grown_default = patch(
        &app,
        &eve,
        &format!("/roles/{}", acme.seller_role),
        json!({ "permissions": ["users.manage"] }),
    )
    .await;
    let manager_edited = patch(
        &app,
        &eve,
        &format!("/roles/{}", acme.manager_role),
        json!({ "name": "Renamed" }),
    )
    .await;
    let created_within = call(
        &app,
        Method::POST,
        "/roles",
        &eve,
        Some(new_role(json!(["roles.manage"]))),
    )
    .await;

    assert_refused(&created_beyond, "create a role with users.manage");
    assert_refused(&grown_own, "add users.manage to own role");
    assert_refused(&grown_default, "add users.manage to a default role");
    assert_refused(&manager_edited, "rename a role carrying users.manage");
    assert_eq!(
        created_within.status,
        StatusCode::CREATED,
        "{}",
        created_within.body
    );
    assert_eq!(
        me(&app, &eve).await.json()["permissions"],
        json!(["roles.manage"])
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn an_owner_can_make_and_unmake_owners(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;
    let (bia_id, bia) = join(&app, &acme.ana, "bia@acme.test", &[&acme.owner_role]).await;
    assert_eq!(
        me(&app, &bia).await.json()["permissions"],
        json!([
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
        ])
    );

    let demoted = patch(
        &app,
        &acme.ana,
        &format!("/users/{bia_id}"),
        json!({ "role_ids": [acme.manager_role] }),
    )
    .await;

    assert_eq!(demoted.status, StatusCode::OK, "{}", demoted.body);
    assert_eq!(
        me(&app, &bia).await.json()["permissions"],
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
    );
}

/// Holding every permission doesn't make you an owner: the owner role and
/// owners themselves stay out of reach (a reset would be a takeover).
#[sqlx::test(migrations = "../../migrations")]
async fn holding_the_whole_catalog_is_not_being_an_owner(pool: PgPool) {
    let app = support::app(pool);
    let acme = company(&app).await;
    let body = json!({ "name": "Admin", "permissions": ["catalog.manage", "costs.view", "reports.view", "roles.manage", "sales.cancel", "sales.create", "settings.manage", "stock.manage", "stores.manage", "users.manage"] });
    let admin_role = call(&app, Method::POST, "/roles", &acme.ana, Some(body))
        .await
        .json();
    let admin_role = admin_role["id"].as_str().unwrap().to_owned();
    let (_, zed) = join(&app, &acme.ana, "zed@acme.test", &[&admin_role]).await;
    let ana_id = my_id(&app, &acme.ana).await;
    let reset_path = format!("/users/{ana_id}/password-reset");

    let reset = call(&app, Method::POST, &reset_path, &zed, Some(json!({}))).await;
    let made_owner = create_user(&app, &zed, "o@acme.test", &[&acme.owner_role]).await;

    assert_refused(&reset, "reset an owner's password");
    assert_refused(&made_owner, "grant the owner role");
    assert_eq!(me(&app, &acme.ana).await.status, StatusCode::OK);
}
