//! A payment link whose address InfinitePay didn't give: it stands, its
//! units reserved, and asks again for the same order while it waits.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use ::sales::GatewayError;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Duration;

mod support;

use support::catalog::{expect, id_of};
use support::links::*;
use support::sales::scan_for_sale;

/// The link stands without its address; a retry and a repeat ask again with
/// the same order, though the product was renamed meanwhile.
#[sqlx::test(migrations = "../../migrations")]
async fn a_link_without_an_address_asks_again_for_the_same_order(pool: PgPool) {
    let x = link_shop(pool, 2).await;
    let app = x.app(Duration::ZERO);
    let body = x.body(&[0]);
    x.gateway
        .fail_with(Some(GatewayError::Unavailable("HTTP 502".to_owned())));
    let made = expect(
        &post_link(&app, x.seller(), body.clone()).await,
        StatusCode::CREATED,
    );
    let id = id_of(&made);
    assert_eq!(made["url"], Value::Null);
    assert_eq!(
        (&made["status"], &made["url_problem"]),
        (&json!("waiting"), &json!("unavailable"))
    );
    let shown = expect(&show_link(&app, x.seller(), &id).await, StatusCode::OK);
    assert_eq!(shown["url_problem"], Value::Null, "of that request only");
    let scan = scan_for_sale(&app, x.seller(), x.natal(), x.code(0)).await;
    assert_eq!(
        expect(&scan, StatusCode::OK)["sellable"],
        false,
        "still reserved"
    );

    sqlx::query("UPDATE products SET name = 'Outro nome'")
        .execute(&x.pool)
        .await
        .unwrap();
    x.gateway
        .fail_with(Some(GatewayError::Refused("HTTP 403".to_owned())));
    let later = x.app(Duration::hours(1));
    let again = expect(
        &act_on(&later, x.seller(), &id, "url").await,
        StatusCode::OK,
    );
    assert_eq!(
        (&again["url"], &again["url_problem"]),
        (&Value::Null, &json!("refused"))
    );
    let repeat = expect(
        &post_link(&later, x.seller(), body.clone()).await,
        StatusCode::OK,
    );
    assert_eq!(repeat["url_problem"], "refused");
    x.gateway.fail_with(None);
    let given = expect(
        &act_on(&later, x.seller(), &id, "url").await,
        StatusCode::OK,
    );
    assert_eq!(
        (&given["url"], &given["url_problem"]),
        (&json!(page(4)), &Value::Null)
    );
    let orders = x.gateway.orders();
    assert_eq!(orders.len(), 4);
    assert!(
        orders.iter().all(|order| *order == orders[0]),
        "one purchase"
    );

    let says = |why: &str| format!("payment link {id} can't get an address: {why}");
    let reply = act_on(&later, x.seller(), &id, "url").await;
    assert_eq!(
        refused(&reply, StatusCode::CONFLICT),
        says("it already has one")
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_link_that_stopped_waiting_gets_no_address(pool: PgPool) {
    let x = link_shop(pool, 3).await;
    let app = x.app(Duration::ZERO);
    x.gateway
        .fail_with(Some(GatewayError::Unavailable("HTTP 502".to_owned())));
    let [expired, given_up, paid] = [
        id_of(&x.link(&[0]).await),
        id_of(&x.link(&[1]).await),
        id_of(&x.link(&[2]).await),
    ];
    expect(
        &act_on(&app, x.seller(), &given_up, "give-up").await,
        StatusCode::OK,
    );
    expect(
        &confirm(&app, x.seller(), &paid, "pix").await,
        StatusCode::OK,
    );
    x.gateway.fail_with(None);
    let deadline = x.app(Duration::hours(24));
    for (id, why) in [
        (expired, "it expired"),
        (given_up, "it was given up"),
        (paid, "it was already paid"),
    ] {
        let reply = act_on(&deadline, x.seller(), &id, "url").await;
        let says = format!("payment link {id} can't get an address: {why}");
        assert_eq!(refused(&reply, StatusCode::CONFLICT), says);
    }
    assert_eq!(x.gateway.orders().len(), 3, "asked for nothing more");
}
