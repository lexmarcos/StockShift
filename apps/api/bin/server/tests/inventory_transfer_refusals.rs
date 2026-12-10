//! What a transfer refuses, through the real router: each refusal names the
//! unit or store and says why; retries with the same key are one transfer.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::catalog::{act, expect};
use support::inventory::{create_store, product_variant, receive, write_off, write_off_body};
use support::moves::{receive_units, send_transfer, sides, transfer, transfer_body};

#[sqlx::test(migrations = "../../migrations")]
async fn a_transfer_names_the_unit_it_cant_take(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let natal = receive(&app, &x.natal_op, &x.s.natal, &variant, 2).await;
    let jandu = receive(&app, &x.jandu_op, &x.s.jandu, &variant, 1).await;
    let route = (x.s.natal.as_str(), x.s.jandu.as_str());
    transfer(&app, &x.natal_op, route, &[&natal[0]]).await;
    expect(
        &write_off(
            &app,
            &x.natal_op,
            write_off_body(&x.s.natal, &[&natal[1]], "damaged"),
        )
        .await,
        StatusCode::CREATED,
    );

    let cases = [
        (
            &x.s.shop.operator,
            natal[0].as_str(),
            "in transit between stores",
        ),
        (&x.natal_op, natal[0].as_str(), "in transit between stores"),
        (&x.natal_op, natal[1].as_str(), "already written off"),
        (&x.s.shop.operator, jandu[0].as_str(), "in another store"),
    ];
    for (who, code, why) in cases {
        let reply = send_transfer(&app, who, transfer_body(route.0, route.1, &[code])).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{code}: {}", reply.body);
        let detail = expect(&reply, StatusCode::CONFLICT)["detail"].clone();
        assert_eq!(detail, format!("unit {code} can't be transferred: {why}"));
    }
    // A unit in a store the caller can't see, or that doesn't exist: 404.
    for code in [jandu[0].as_str(), "7K3QX9M"] {
        let reply =
            send_transfer(&app, &x.natal_op, transfer_body(route.0, route.1, &[code])).await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_FOUND,
            "{code}: {}",
            reply.body
        );
    }
    // Written off from the origin's side: still "in transit", not a 404.
    let reply = write_off(
        &app,
        &x.natal_op,
        write_off_body(&x.s.natal, &[&natal[0]], "damaged"),
    )
    .await;
    let detail = expect(&reply, StatusCode::CONFLICT)["detail"].clone();
    assert_eq!(
        detail,
        format!(
            "unit {} can't be written off: in transit between stores",
            natal[0]
        )
    );
    let reply = write_off(
        &app,
        &x.jandu_op,
        write_off_body(&x.s.jandu, &[&natal[0]], "damaged"),
    )
    .await;
    let detail = expect(&reply, StatusCode::CONFLICT)["detail"].clone();
    assert_eq!(
        detail,
        format!(
            "unit {} can't be written off: in transit between stores",
            natal[0]
        )
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_stores_must_differ_exist_be_active_and_the_origin_be_yours(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let code = receive(&app, &x.natal_op, &x.s.natal, &variant, 1)
        .await
        .remove(0);
    let closed = create_store(&app, &x.s.shop.owner, "Fechada").await;
    expect(
        &act(&app, &x.s.shop.owner, &format!("/stores/{closed}/archive")).await,
        StatusCode::OK,
    );
    let other = support::moves::sides(&app, "other").await;

    let same = send_transfer(
        &app,
        &x.natal_op,
        transfer_body(&x.s.natal, &x.s.natal, &[&code]),
    )
    .await;
    assert_eq!(
        same.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        same.body
    );
    let not_mine = send_transfer(
        &app,
        &x.jandu_op,
        transfer_body(&x.s.natal, &x.s.jandu, &[&code]),
    )
    .await;
    assert_eq!(
        not_mine.status,
        StatusCode::NOT_FOUND,
        "origin the caller can't access"
    );
    for to in [Uuid::now_v7().to_string(), other.s.jandu.clone()] {
        let reply =
            send_transfer(&app, &x.natal_op, transfer_body(&x.s.natal, &to, &[&code])).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{to}: {}", reply.body);
    }
    let archived = send_transfer(
        &app,
        &x.natal_op,
        transfer_body(&x.s.natal, &closed, &[&code]),
    )
    .await;
    assert_eq!(archived.status, StatusCode::CONFLICT, "{}", archived.body);
    assert!(archived.body.contains("archived"), "{}", archived.body);
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_key_is_one_transfer_and_open_transfers_keep_stores_active(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let code = receive(&app, &x.natal_op, &x.s.natal, &variant, 1)
        .await
        .remove(0);
    let body = transfer_body(&x.s.natal, &x.s.jandu, &[&code]);
    let first = expect(
        &send_transfer(&app, &x.natal_op, body.clone()).await,
        StatusCode::CREATED,
    );
    let again = expect(
        &send_transfer(&app, &x.natal_op, body.clone()).await,
        StatusCode::OK,
    );
    assert_eq!(first["id"], again["id"]);
    let stranger = send_transfer(&app, &x.s.shop.seller, body).await;
    assert_eq!(
        stranger.status,
        StatusCode::FORBIDDEN,
        "sellers lack stock.manage"
    );

    // The destination is empty, but the transfer must be able to arrive.
    let archive = act(
        &app,
        &x.s.shop.owner,
        &format!("/stores/{}/archive", x.s.jandu),
    )
    .await;
    assert_eq!(archive.status, StatusCode::CONFLICT, "{}", archive.body);
    assert!(archive.body.contains("open transfer"), "{}", archive.body);

    let id = first["id"].as_str().unwrap();
    let outside = receive_units(&app, &x.jandu_op, id, &["7K3QX9M"]).await;
    let detail = expect(&outside, StatusCode::CONFLICT)["detail"].clone();
    assert_eq!(
        detail,
        "unit 7K3QX9M can't be received: it is not part of this transfer"
    );
    let malformed = receive_units(&app, &x.jandu_op, id, &["7K3QX9A"]).await;
    assert_eq!(malformed.status, StatusCode::UNPROCESSABLE_ENTITY);
    let none = receive_units(&app, &x.jandu_op, &Uuid::now_v7().to_string(), &[&code]).await;
    assert_eq!(none.status, StatusCode::NOT_FOUND);
    let body = json!({ "unit_codes": [] });
    let empty = support::catalog::post(
        &app,
        &x.jandu_op,
        &format!("/stock/transfers/{id}/receive"),
        body,
    )
    .await;
    assert_eq!(empty.status, StatusCode::UNPROCESSABLE_ENTITY);
}
