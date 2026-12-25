//! `/roles/*` and `/permissions` through the real router and Postgres.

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
use support::team::{call, get, join, system_role};

const UNKNOWN_ID: &str = "00000000-0000-0000-0000-000000000000";

async fn owner(app: &Router) -> String {
    signup(app, "ana@acme.test").await.session_cookie()
}

async fn create_role(app: &Router, cookie: &str, name: &str, permissions: &[&str]) -> Reply {
    let body = json!({ "name": name, "permissions": permissions });
    call(app, Method::POST, "/roles", cookie, Some(body)).await
}

async fn patch_role(app: &Router, cookie: &str, id: &str, body: Value) -> Reply {
    call(
        app,
        Method::PATCH,
        &format!("/roles/{id}"),
        cookie,
        Some(body),
    )
    .await
}

async fn delete_role(app: &Router, cookie: &str, id: &str) -> Reply {
    call(app, Method::DELETE, &format!("/roles/{id}"), cookie, None).await
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_company_starts_with_four_default_roles(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;

    let roles = get(&app, "/roles", &ana).await;

    assert_eq!(roles.status, StatusCode::OK, "{}", roles.body);
    let roles = roles.json();
    let summary: Vec<(Value, Value, Value)> = roles
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            (
                r["system_key"].clone(),
                r["permissions"].clone(),
                r["user_count"].clone(),
            )
        })
        .collect();
    assert_eq!(
        summary,
        [
            (
                json!("owner"),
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
                ]),
                json!(1)
            ),
            (
                json!("manager"),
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
                ]),
                json!(0)
            ),
            (
                json!("stock_operator"),
                json!(["catalog.manage", "costs.view", "stock.manage"]),
                json!(0)
            ),
            (json!("seller"), json!(["sales.create"]), json!(0)),
        ]
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_catalog_lists_every_permission(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;

    let catalog = get(&app, "/permissions", &ana).await;

    assert_eq!(catalog.status, StatusCode::OK, "{}", catalog.body);
    assert_eq!(
        catalog.json(),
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

/// The role list serves both kinds of manager; the catalog and every write
/// need roles.manage.
#[sqlx::test(migrations = "../../migrations")]
async fn who_may_see_and_edit_roles(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let editor_role = create_role(&app, &ana, "Editor", &["roles.manage"])
        .await
        .json();
    let editor_role = editor_role["id"].as_str().unwrap();
    let manager = system_role(&app, &ana, "manager").await;
    let seller = system_role(&app, &ana, "seller").await;
    let (_, max) = join(&app, &ana, "max@acme.test", &[&manager]).await;
    let (_, eve) = join(&app, &ana, "eve@acme.test", &[editor_role]).await;
    let (_, sam) = join(&app, &ana, "sam@acme.test", &[&seller]).await;

    assert_eq!(get(&app, "/roles", &max).await.status, StatusCode::OK);
    assert_eq!(get(&app, "/roles", &eve).await.status, StatusCode::OK);
    let refused = get(&app, "/roles", &sam).await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN);
    assert!(
        refused.body.contains("users.manage or roles.manage"),
        "{}",
        refused.body
    );
    for reply in [
        get(&app, "/permissions", &max).await,
        create_role(&app, &max, "Nope", &[]).await,
        patch_role(&app, &max, &seller, json!({ "name": "Caixa" })).await,
        delete_role(&app, &max, editor_role).await,
    ] {
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);
        assert!(reply.body.contains("roles.manage"), "{}", reply.body);
    }
    assert_eq!(get(&app, "/permissions", &eve).await.status, StatusCode::OK);
}

#[sqlx::test(migrations = "../../migrations")]
async fn custom_roles_are_created_with_valid_unique_names(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;

    let created = create_role(
        &app,
        &ana,
        " Supervisor ",
        &["users.manage", "users.manage"],
    )
    .await;
    let duplicate = create_role(&app, &ana, "Supervisor", &[]).await;
    let clashes_with_default = create_role(&app, &ana, "Gerente", &[]).await;
    let unknown = create_role(&app, &ana, "Weird", &["stock.teleport"]).await;
    let blank = create_role(&app, &ana, "  ", &[]).await;

    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    let role = created.json();
    assert_eq!(role["name"], "Supervisor");
    assert_eq!(role["system_key"], Value::Null);
    assert_eq!(role["permissions"], json!(["users.manage"]));
    assert_eq!(duplicate.status, StatusCode::CONFLICT);
    assert_eq!(clashes_with_default.status, StatusCode::CONFLICT);
    assert_eq!(unknown.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(unknown.body.contains("stock.teleport"), "{}", unknown.body);
    assert_eq!(blank.status, StatusCode::UNPROCESSABLE_ENTITY);
    // Every company has its own namespace.
    let globex = signup(&app, "bia@globex.test").await.session_cookie();
    assert_eq!(
        create_role(&app, &globex, "Supervisor", &[]).await.status,
        StatusCode::CREATED
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn role_edits_apply_to_holders_on_the_next_request(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let role = create_role(&app, &ana, "Supervisor", &[]).await.json();
    let id = role["id"].as_str().unwrap();
    let (_, bia) = join(&app, &ana, "bia@acme.test", &[id]).await;
    assert_eq!(me(&app, &bia).await.json()["permissions"], json!([]));

    let edited = patch_role(
        &app,
        &ana,
        id,
        json!({ "name": "Chefe", "permissions": ["users.manage"] }),
    )
    .await;

    assert_eq!(edited.status, StatusCode::OK, "{}", edited.body);
    assert_eq!(edited.json()["name"], "Chefe");
    assert_eq!(edited.json()["user_count"], 1);
    assert_eq!(
        me(&app, &bia).await.json()["permissions"],
        json!(["users.manage"])
    );
    let emptied = patch_role(&app, &ana, id, json!({ "permissions": [] })).await;
    assert_eq!(emptied.json()["permissions"], json!([]));
    assert_eq!(me(&app, &bia).await.json()["permissions"], json!([]));
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_owner_role_is_immutable_and_defaults_are_kept(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let owner_role = system_role(&app, &ana, "owner").await;
    let seller = system_role(&app, &ana, "seller").await;

    for body in [
        json!({ "name": "Chefe" }),
        json!({ "permissions": ["users.manage"] }),
    ] {
        let reply = patch_role(&app, &ana, &owner_role, body.clone()).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{body}: {}", reply.body);
    }
    let deleted = delete_role(&app, &ana, &owner_role).await;
    assert_eq!(deleted.status, StatusCode::CONFLICT, "{}", deleted.body);
    assert!(deleted.body.contains("owner role"), "{}", deleted.body);
    let default_deleted = delete_role(&app, &ana, &seller).await;
    assert_eq!(
        default_deleted.status,
        StatusCode::CONFLICT,
        "{}",
        default_deleted.body
    );
    let default_edited = patch_role(
        &app,
        &ana,
        &seller,
        json!({ "name": "Caixa", "permissions": ["users.manage"] }),
    )
    .await;
    assert_eq!(
        default_edited.status,
        StatusCode::OK,
        "{}",
        default_edited.body
    );

    let roles = get(&app, "/roles", &ana).await.json();
    assert_eq!(roles[0]["name"], "Dono");
    assert_eq!(roles.as_array().unwrap().len(), 4);
}

/// Any permissions edit of the owner role is the same 409, including sets
/// that would change no row (it has none, so `[]` used to answer 200).
#[sqlx::test(migrations = "../../migrations")]
async fn every_owner_role_permissions_edit_is_the_same_409(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let owner_role = system_role(&app, &ana, "owner").await;
    let before = get(&app, "/roles", &ana).await.body;

    let mut bodies = Vec::new();
    for permissions in [
        json!([]),
        json!(["users.manage"]),
        json!(["catalog.manage", "roles.manage", "users.manage"]),
    ] {
        let body = json!({ "permissions": permissions });
        let reply = patch_role(&app, &ana, &owner_role, body.clone()).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{body}: {}", reply.body);
        bodies.push(reply.body);
    }
    let renamed_too = json!({ "name": "Dono", "permissions": [] });
    let renamed = patch_role(&app, &ana, &owner_role, renamed_too).await;
    assert_eq!(renamed.status, StatusCode::CONFLICT, "{}", renamed.body);

    bodies.dedup();
    assert_eq!(bodies.len(), 1, "409 bodies differ: {bodies:?}");
    assert!(
        bodies[0].contains("its permissions can't be edited"),
        "{bodies:?}"
    );
    assert_eq!(get(&app, "/roles", &ana).await.body, before);
}

#[sqlx::test(migrations = "../../migrations")]
async fn only_unassigned_roles_can_be_deleted(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let assigned = create_role(&app, &ana, "Assigned", &[]).await.json()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let spare = create_role(&app, &ana, "Spare", &[]).await.json()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (bia_id, _) = join(&app, &ana, "bia@acme.test", &[&assigned]).await;

    let in_use = delete_role(&app, &ana, &assigned).await;
    let removed = delete_role(&app, &ana, &spare).await;

    assert_eq!(in_use.status, StatusCode::CONFLICT, "{}", in_use.body);
    assert_eq!(removed.status, StatusCode::NO_CONTENT, "{}", removed.body);
    assert_eq!(
        delete_role(&app, &ana, &spare).await.status,
        StatusCode::NOT_FOUND
    );
    let bia = get(&app, &format!("/users/{bia_id}"), &ana).await.json();
    assert_eq!(
        bia["roles"][0]["id"],
        assigned.as_str(),
        "the refused delete stripped the role"
    );
}

/// Another company's role id answers exactly like an unknown one.
#[sqlx::test(migrations = "../../migrations")]
async fn another_companys_roles_are_not_found(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let globex = signup(&app, "bia@globex.test").await.session_cookie();
    let theirs = create_role(&app, &globex, "Theirs", &[]).await.json()["id"]
        .as_str()
        .unwrap()
        .to_owned();

    for id in [theirs.as_str(), UNKNOWN_ID] {
        let edited = patch_role(&app, &ana, id, json!({ "name": "Hacked" })).await;
        let deleted = delete_role(&app, &ana, id).await;
        assert_eq!(
            edited.status,
            StatusCode::NOT_FOUND,
            "{id}: {}",
            edited.body
        );
        assert_eq!(
            deleted.status,
            StatusCode::NOT_FOUND,
            "{id}: {}",
            deleted.body
        );
        assert_eq!(edited.json()["detail"], format!("role {id} not found"));
    }
    let theirs_now = get(&app, "/roles", &globex).await.json();
    assert!(
        theirs_now.to_string().contains("\"Theirs\""),
        "{theirs_now}"
    );
    assert!(!get(&app, "/roles", &ana).await.body.contains(&theirs));
}
