//! `/users/*` through the real router and Postgres.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use axum::Router;
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;

mod support;

use support::client::{PASSWORD, Reply, login, me, signup};
use support::team::{call, create_user, get, join, my_id, system_role};

async fn owner(app: &Router) -> String {
    signup(app, "ana@acme.test").await.session_cookie()
}

async fn write(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::POST, path, cookie, Some(body)).await
}

async fn patch(app: &Router, cookie: &str, path: &str, body: Value) -> Reply {
    call(app, Method::PATCH, path, cookie, Some(body)).await
}

fn is_temporary_password(value: &Value) -> bool {
    let text = value.as_str().unwrap_or_default();
    let groups: Vec<&str> = text.split('-').collect();
    groups.len() == 4 && groups.iter().all(|group| group.len() == 4)
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_new_user_gets_a_temporary_password_they_must_replace(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let seller = system_role(&app, &ana, "seller").await;

    let created = create_user(&app, &ana, " Bia@Acme.TEST ", &[&seller]).await;

    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    let body = created.json();
    assert!(is_temporary_password(&body["temporary_password"]), "{body}");
    assert_eq!(body["user"]["email"], "bia@acme.test");
    assert_eq!(body["user"]["status"], "active");
    assert_eq!(body["user"]["must_change_password"], true);
    assert_eq!(body["user"]["roles"][0]["system_key"], "seller");
    let temporary = body["temporary_password"].as_str().unwrap();
    let session = login(&app, "bia@acme.test", temporary).await;
    assert_eq!(session.status, StatusCode::NO_CONTENT, "{}", session.body);
    let bia = session.session_cookie();
    assert_eq!(me(&app, &bia).await.json()["must_change_password"], true);
    let blocked = get(&app, "/roles", &bia).await;
    assert_eq!(blocked.status, StatusCode::FORBIDDEN);
    assert!(
        blocked.body.contains("password change required"),
        "{}",
        blocked.body
    );

    let change = json!({ "current_password": temporary, "new_password": PASSWORD });
    assert_eq!(
        write(&app, &bia, "/auth/password", change).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(me(&app, &bia).await.json()["must_change_password"], false);
    assert_eq!(
        login(&app, "bia@acme.test", temporary).await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn users_are_listed_and_shown_without_secrets(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let created = create_user(&app, &ana, "bia@acme.test", &[]).await.json();
    let id = created["user"]["id"].as_str().unwrap();
    let temporary = created["temporary_password"].as_str().unwrap();

    let list = get(&app, "/users", &ana).await;
    let shown = get(&app, &format!("/users/{id}"), &ana).await;

    assert_eq!(list.status, StatusCode::OK, "{}", list.body);
    let list = list.json();
    assert_eq!(list.as_array().unwrap().len(), 2, "{list}");
    assert_eq!(list[0]["email"], "ana@acme.test");
    assert_eq!(list[0]["roles"][0]["system_key"], "owner");
    assert_eq!(list[1]["email"], "bia@acme.test");
    assert_eq!(list[1]["roles"], json!([]));
    assert!(list[1]["created_at"].as_str().unwrap().contains('T'));
    assert_eq!(shown.status, StatusCode::OK);
    assert_eq!(shown.json()["email"], "bia@acme.test");
    for body in [list.to_string(), shown.body] {
        assert!(
            !body.contains(temporary) && !body.contains("argon2"),
            "{body}"
        );
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn invalid_or_duplicate_users_are_rejected(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let globex = signup(&app, "bia@globex.test").await.session_cookie();
    let their_role = system_role(&app, &globex, "seller").await;
    let unknown = "00000000-0000-0000-0000-000000000000";

    let duplicate = create_user(&app, &ana, "ANA@acme.test", &[]).await;
    let taken_elsewhere = create_user(&app, &ana, "bia@globex.test", &[]).await;
    let bad_email = create_user(&app, &ana, "bia@@acme", &[]).await;
    let blank = write(
        &app,
        &ana,
        "/users",
        json!({ "email": "c@acme.test", "display_name": " " }),
    )
    .await;
    let foreign_role = create_user(&app, &ana, "d@acme.test", &[&their_role]).await;
    let unknown_role = create_user(&app, &ana, "e@acme.test", &[unknown]).await;

    assert_eq!(duplicate.status, StatusCode::CONFLICT, "{}", duplicate.body);
    assert_eq!(taken_elsewhere.status, StatusCode::CONFLICT);
    assert_eq!(bad_email.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(blank.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        foreign_role.status,
        StatusCode::NOT_FOUND,
        "{}",
        foreign_role.body
    );
    assert_eq!(unknown_role.status, StatusCode::NOT_FOUND);
    // Another company's role looks exactly like a role that doesn't exist.
    let foreign_detail = foreign_role.json()["detail"]
        .as_str()
        .unwrap()
        .replace(&their_role, "ID");
    let unknown_detail = unknown_role.json()["detail"]
        .as_str()
        .unwrap()
        .replace(unknown, "ID");
    assert_eq!(foreign_detail, unknown_detail);
    let users = get(&app, "/users", &ana).await.json();
    assert_eq!(
        users.as_array().unwrap().len(),
        1,
        "a rejected user was created: {users}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn renames_and_role_changes_apply_on_the_next_request(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let manager = system_role(&app, &ana, "manager").await;
    let seller = system_role(&app, &ana, "seller").await;
    let (bia_id, bia) = join(&app, &ana, "bia@acme.test", &[&seller]).await;
    assert_eq!(
        me(&app, &bia).await.json()["permissions"],
        json!(["sales.create"])
    );

    let path = format!("/users/{bia_id}");
    let updated = patch(
        &app,
        &ana,
        &path,
        json!({ "display_name": " Bia Souza ", "role_ids": [manager, manager] }),
    )
    .await;

    assert_eq!(updated.status, StatusCode::OK, "{}", updated.body);
    let updated = updated.json();
    assert_eq!(updated["display_name"], "Bia Souza");
    assert_eq!(updated["roles"].as_array().unwrap().len(), 1);
    assert_eq!(updated["roles"][0]["system_key"], "manager");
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
    let cleared = patch(&app, &ana, &path, json!({ "role_ids": [] })).await;
    assert_eq!(cleared.json()["roles"], json!([]));
    let invalid = patch(&app, &ana, &path, json!({ "display_name": "a\nb" })).await;
    assert_eq!(invalid.status, StatusCode::UNPROCESSABLE_ENTITY);
}

/// Self-rules: no locking yourself out, no changing your own roles, and your
/// own password only through /auth/password (which asks for the current one).
#[sqlx::test(migrations = "../../migrations")]
async fn managers_cannot_disable_demote_or_reset_themselves(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let id = my_id(&app, &ana).await;
    let manager = system_role(&app, &ana, "manager").await;

    let disabled = write(&app, &ana, &format!("/users/{id}/disable"), json!({})).await;
    let demoted = patch(
        &app,
        &ana,
        &format!("/users/{id}"),
        json!({ "role_ids": [manager] }),
    )
    .await;
    let reset = write(
        &app,
        &ana,
        &format!("/users/{id}/password-reset"),
        json!({}),
    )
    .await;
    let renamed = patch(
        &app,
        &ana,
        &format!("/users/{id}"),
        json!({ "display_name": "Ana S." }),
    )
    .await;

    for reply in [&disabled, &demoted, &reset] {
        assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    }
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.body);
    let me = me(&app, &ana).await.json();
    assert_eq!(
        me["permissions"],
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
    assert_eq!(
        login(&app, "ana@acme.test", PASSWORD).await.status,
        StatusCode::NO_CONTENT
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn disabling_ends_every_session_now_and_for_good(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let (bia_id, bia) = join(&app, &ana, "bia@acme.test", &[]).await;
    let bia_elsewhere = login(&app, "bia@acme.test", PASSWORD)
        .await
        .session_cookie();

    let disabled = write(&app, &ana, &format!("/users/{bia_id}/disable"), json!({})).await;

    assert_eq!(disabled.status, StatusCode::NO_CONTENT, "{}", disabled.body);
    assert_eq!(me(&app, &bia).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        me(&app, &bia_elsewhere).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        login(&app, "bia@acme.test", PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        get(&app, &format!("/users/{bia_id}"), &ana).await.json()["status"],
        "disabled"
    );

    let enabled = write(&app, &ana, &format!("/users/{bia_id}/enable"), json!({})).await;

    assert_eq!(enabled.status, StatusCode::NO_CONTENT);
    assert_eq!(
        me(&app, &bia).await.status,
        StatusCode::UNAUTHORIZED,
        "re-enabling revived a session"
    );
    assert_eq!(
        login(&app, "bia@acme.test", PASSWORD).await.status,
        StatusCode::NO_CONTENT
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_reset_issues_a_new_temporary_password_and_ends_sessions(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let (bia_id, bia) = join(&app, &ana, "bia@acme.test", &[]).await;
    let ana_elsewhere = login(&app, "ana@acme.test", PASSWORD)
        .await
        .session_cookie();

    let reset = write(
        &app,
        &ana,
        &format!("/users/{bia_id}/password-reset"),
        json!({}),
    )
    .await;

    assert_eq!(reset.status, StatusCode::OK, "{}", reset.body);
    let temporary = reset.json()["temporary_password"].clone();
    assert!(is_temporary_password(&temporary), "{}", reset.body);
    assert_eq!(me(&app, &bia).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        me(&app, &ana_elsewhere).await.status,
        StatusCode::OK,
        "the manager's sessions ended"
    );
    assert_eq!(
        login(&app, "bia@acme.test", PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    let fresh = login(&app, "bia@acme.test", temporary.as_str().unwrap()).await;
    assert_eq!(fresh.status, StatusCode::NO_CONTENT);
    assert_eq!(
        me(&app, &fresh.session_cookie()).await.json()["must_change_password"],
        true
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn user_routes_need_users_manage(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let seller = system_role(&app, &ana, "seller").await;
    let manager = system_role(&app, &ana, "manager").await;
    let (_, sam) = join(&app, &ana, "sam@acme.test", &[&seller]).await;
    let (_, max) = join(&app, &ana, "max@acme.test", &[&manager]).await;
    let ana_id = my_id(&app, &ana).await;

    for (method, path) in user_routes(&ana_id) {
        let body = (method != Method::GET).then(|| json!({}));
        let reply = call(&app, method.clone(), &path, &sam, body).await;
        assert_eq!(
            reply.status,
            StatusCode::FORBIDDEN,
            "{method} {path}: {}",
            reply.body
        );
        assert!(reply.body.contains("users.manage"), "{}", reply.body);
    }
    assert_eq!(get(&app, "/users", &max).await.status, StatusCode::OK);
}

fn user_routes(id: &str) -> Vec<(Method, String)> {
    vec![
        (Method::GET, "/users".to_owned()),
        (Method::POST, "/users".to_owned()),
        (Method::GET, format!("/users/{id}")),
        (Method::PATCH, format!("/users/{id}")),
        (Method::POST, format!("/users/{id}/disable")),
        (Method::POST, format!("/users/{id}/enable")),
        (Method::POST, format!("/users/{id}/password-reset")),
    ]
}

/// Another company's user id answers exactly like an unknown one: 404,
/// never 403, and nothing changes on the other side.
#[sqlx::test(migrations = "../../migrations")]
async fn another_companys_users_are_not_found(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;
    let globex = signup(&app, "bia@globex.test").await.session_cookie();
    let (cid_id, cid) = join(&app, &globex, "cid@globex.test", &[]).await;

    for (method, path) in user_routes(&cid_id).into_iter().skip(2) {
        let body = json!({ "display_name": "Hacked", "role_ids": [] });
        let reply = call(
            &app,
            method.clone(),
            &path,
            &ana,
            (method != Method::GET).then_some(body),
        )
        .await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_FOUND,
            "{method} {path}: {}",
            reply.body
        );
        let unknown = path.replace(&cid_id, "00000000-0000-0000-0000-000000000000");
        let detail = reply.json()["detail"]
            .as_str()
            .unwrap()
            .replace(&cid_id, "ID");
        let reply = call(
            &app,
            method.clone(),
            &unknown,
            &ana,
            (method != Method::GET).then(|| json!({})),
        )
        .await;
        assert_eq!(
            reply.json()["detail"]
                .as_str()
                .unwrap()
                .replace("00000000-0000-0000-0000-000000000000", "ID"),
            detail
        );
    }
    assert_eq!(
        me(&app, &cid).await.status,
        StatusCode::OK,
        "Cid was disabled or reset"
    );
    let cid_seen = get(&app, &format!("/users/{cid_id}"), &globex).await.json();
    assert_eq!(cid_seen["display_name"], "Member");
    let listed = get(&app, "/users", &ana).await.json();
    assert_eq!(listed.as_array().unwrap().len(), 1, "{listed}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_malformed_id_is_a_problem_json_422(pool: PgPool) {
    let app = support::app(pool);
    let ana = owner(&app).await;

    let reply = get(&app, "/users/not-a-uuid", &ana).await;

    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.body
    );
    assert_eq!(reply.headers["content-type"], "application/problem+json");
}
