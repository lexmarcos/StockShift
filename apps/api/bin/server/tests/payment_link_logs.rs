//! What the log says of a payment link. Alone in this binary: with a single
//! scoped subscriber alive, `tracing` asks only the thread that reaches a log
//! call first whether it is enabled, and remembers the answer. A test running
//! beside this one, with no subscriber, would silence lines looked for here.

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
use tracing::instrument::WithSubscriber;

mod support;

use support::catalog::{expect, id_of};
use support::links::*;
use support::logs::CapturedLogs;
use support::sales::customer_id;

/// At DEBUG, over a whole life, failures included: neither the reference,
/// the address, nor anything of the customer.
#[sqlx::test(migrations = "../../migrations")]
async fn the_log_names_links_only_by_id(pool: PgPool) {
    let x = link_shop(pool, 1).await;
    let app = x.app(Duration::ZERO);
    let bia = customer_id(&app, x.seller(), "Beatriz Segredo").await;
    let mut body = x.body(&[0]);
    body["customer_id"] = json!(bia);
    body["note"] = json!("Rua das Flores");
    let logs = CapturedLogs::default();
    let life = async {
        x.gateway
            .fail_with(Some(GatewayError::Refused("HTTP 403, code x_y".to_owned())));
        let made = expect(
            &post_link(&app, x.seller(), body.clone()).await,
            StatusCode::CREATED,
        );
        let id = id_of(&made);
        x.gateway.fail_with(None);
        expect(&act_on(&app, x.seller(), &id, "url").await, StatusCode::OK);
        expect(&confirm(&app, x.seller(), &id, "pix").await, StatusCode::OK);
        assert_eq!(
            act_on(&app, x.seller(), &id, "refund").await.status,
            StatusCode::CONFLICT
        );
        x.pool.close().await;
        let broken = show_link(&app, x.seller(), &id).await.status;
        assert_eq!(broken, StatusCode::INTERNAL_SERVER_ERROR);
        id
    };
    let id = life.with_subscriber(logs.subscriber()).await;
    let text = logs.text();
    let problem = text
        .lines()
        .find(|line| line.contains("no address for a payment link"));
    let problem: Value = serde_json::from_str(problem.unwrap()).unwrap();
    assert_eq!(problem["fields"]["link"], json!(id));
    assert_eq!(problem["fields"]["error"], "refused: HTTP 403, code x_y");
    let order_ref = x.gateway.orders()[0].order_ref.as_str().to_owned();
    for secret in [order_ref.as_str(), "lenc=", "Beatriz", "Flores"] {
        assert!(!text.contains(secret), "{secret} in the log: {text}");
    }
}
