//! `POST /card-charge-returns`, the one unauthenticated write to a
//! company's data: no session, one answer whatever the reference, strict
//! shapes, a limit per client IP, nothing in the log.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::io;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use platform::client_ip::ClientIpSource;
use sales::{CHARGE_RETURN_WINDOW, CHARGE_RETURNS_PER_IP};
use serde_json::{Value, json};
use sqlx::PgPool;
use stockshift_server::workers::{AttemptPruner, Ticker};
use time::Month;
use tracing::instrument::WithSubscriber;
use tracing_subscriber::fmt::MakeWriter;

mod support;

use support::catalog::{expect, id_of};
use support::charges::*;
use support::client::{Reply, post, send};
use support::inventory::{app_at, stores, utc};

fn answer(reply: &Reply) -> (StatusCode, String, Vec<String>) {
    let mut names: Vec<String> = reply.headers.keys().map(ToString::to_string).collect();
    names.sort();
    (reply.status, reply.body.clone(), names)
}

/// Known, unknown, returned before, expired: byte for byte the same
/// answer, from a browser with no session.
#[sqlx::test(migrations = "../../migrations")]
async fn every_reference_gets_the_same_answer(pool: PgPool) {
    let app = app_at(pool.clone(), utc(2026, Month::December, 15, (15, 0, 0)));
    let next_day = app_at(pool, utc(2026, Month::December, 16, (15, 0, 0)));
    let x = stores(&app, "acme").await;
    let charge = new_charge(&app, &x.shop.seller, &x.natal, 5000).await;
    let late = new_charge(&app, &x.shop.seller, &x.natal, 5000).await;
    let body = return_body(charge["order_ref"].as_str().unwrap());
    let late_body = return_body(late["order_ref"].as_str().unwrap());

    let known = send_return(&app, body.clone()).await;
    let returned_before = send_return(&app, body).await;
    let unknown = send_return(&app, return_body("ss-2222222222222222222")).await;
    let expired = send_return(&next_day, late_body).await;

    assert_eq!(
        (known.status, known.body.as_str()),
        (StatusCode::NO_CONTENT, "")
    );
    for other in [&returned_before, &unknown, &expired] {
        assert_eq!(answer(other), answer(&known));
    }
    let shown = expect(
        &show_charge(&app, &x.shop.seller, &id_of(&late)).await,
        StatusCode::OK,
    );
    assert_eq!(shown["codes"], Value::Null, "24 h passed");
}

/// InfinitePay sends more than the codes; none of it is taken, and a 422
/// never repeats what was sent.
#[sqlx::test(migrations = "../../migrations")]
async fn malformed_returns_are_refused_without_echo(pool: PgPool) {
    let app = support::app(pool);
    let good = return_body("ss-2222222222222222222");
    let with = |field: &str, value: Value| {
        let mut body = good.clone();
        body[field] = value;
        body
    };
    let cases = [
        with("order_ref", json!("ss-222222222222222222")),
        with("order_ref", json!("SS-2222222222222222222")),
        with("order_ref", json!("teste-credito-mxpeav3d")),
        with("nsu", json!("MALFORMED-NSU")),
        with("aut", json!("")),
        with("aut", json!("MALFORMED AUT")),
        with("aut", json!("MALFORMEDMALFORMED123")),
        with("card_brand", json!("")),
        with("card_brand", json!("<MALFORMED>")),
        with("handle", json!("MALFORMED")),
        with("user_id", json!("MALFORMED")),
        with("access_id", json!("MALFORMED")),
        with("document", json!("MALFORMED")),
    ];
    for body in cases {
        let reply = send_return(&app, body.clone()).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(
            reply.headers.get(header::CONTENT_TYPE).unwrap(),
            "application/problem+json"
        );
        for sent in ["MALFORMED", "222222", "mxpeav3d"] {
            assert!(!reply.body.contains(sent), "{body}: {}", reply.body);
        }
    }
    let mut no_brand = good.clone();
    no_brand.as_object_mut().unwrap().remove("card_brand");
    for body in [no_brand, with("card_brand", Value::Null)] {
        let reply = send_return(&app, body).await;
        assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_sites_page_cant_send_a_return(pool: PgPool) {
    let app = support::app(pool);
    let request = Request::post("/card-charge-returns")
        .header(header::ORIGIN, "https://evil.test")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            return_body("ss-2222222222222222222").to_string(),
        ))
        .unwrap();
    assert_eq!(send(&app, request).await.status, StatusCode::FORBIDDEN);
}

async fn return_from(app: &Router, forwarded_for: &str, body: &Value) -> Reply {
    let request = post("/card-charge-returns").header("x-forwarded-for", forwarded_for);
    send(app, request.body(Body::from(body.to_string())).unwrap()).await
}

/// Good and malformed ones count alike; the next is a 429 that writes
/// nothing, also for a real reference. Another client isn't affected.
#[sqlx::test(migrations = "../../migrations")]
async fn returns_are_limited_per_client_ip(pool: PgPool) {
    let proxy = IpAddr::from([10, 0, 0, 1]);
    let app = support::app_from(pool, proxy, ClientIpSource::LastForwardedFor);
    let x = stores(&app, "acme").await;
    let charge = new_charge(&app, &x.shop.seller, &x.natal, 5000).await;
    let real = return_body(charge["order_ref"].as_str().unwrap());
    let unknown = return_body("ss-2222222222222222222");
    let bad_ref = return_body("not-a-ref");
    let mut bad_aut = unknown.clone();
    bad_aut["aut"] = json!("");
    for n in 0..CHARGE_RETURNS_PER_IP {
        let (body, status) = match n % 3 {
            0 => (&unknown, StatusCode::NO_CONTENT),
            1 => (&bad_ref, StatusCode::UNPROCESSABLE_ENTITY),
            _ => (&bad_aut, StatusCode::UNPROCESSABLE_ENTITY),
        };
        let reply = return_from(&app, "198.51.100.9", body).await;
        assert_eq!(reply.status, status, "{n}: {}", reply.body);
    }

    let limited = return_from(&app, "198.51.100.9", &real).await;
    assert_eq!(
        limited.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        limited.body
    );
    assert_eq!(
        limited.headers.get(header::RETRY_AFTER).unwrap(),
        &CHARGE_RETURN_WINDOW.as_secs().to_string()
    );
    let id = id_of(&charge);
    let codes = async || {
        let reply = show_charge(&app, &x.shop.seller, &id).await;
        expect(&reply, StatusCode::OK)["codes"].clone()
    };
    assert_eq!(codes().await, Value::Null);
    let other = return_from(&app, "198.51.100.10", &real).await;
    assert_eq!(other.status, StatusCode::NO_CONTENT, "{}", other.body);
    assert_eq!(codes().await["aut"], "QDSLRR");
}

/// Log sink shared between the subscriber and the test.
#[derive(Clone, Default)]
struct CapturedLogs(Arc<Mutex<Vec<u8>>>);

impl io::Write for CapturedLogs {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for CapturedLogs {
    type Writer = Self;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

/// At the most talkative level, a return taken, refused, or failing inside
/// (the database gone) leaves its request line and none of its content.
#[sqlx::test(migrations = "../../migrations")]
async fn the_reference_and_the_codes_never_reach_the_log(pool: PgPool) {
    let app = support::app(pool.clone());
    let x = stores(&app, "acme").await;
    let charge = new_charge(&app, &x.shop.seller, &x.natal, 5000).await;
    let order_ref = charge["order_ref"].as_str().unwrap().to_owned();
    let good = return_body(&order_ref);
    let mut malformed = good.clone();
    malformed["card_brand"] = json!("visa;");
    let logs = CapturedLogs::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .with_max_level(tracing::Level::DEBUG)
        .with_writer(logs.clone())
        .finish();
    let requests = async {
        let taken = send_return(&app, good.clone()).await.status;
        let refused = send_return(&app, malformed).await.status;
        pool.close().await;
        (taken, refused, send_return(&app, good.clone()).await.status)
    };
    let statuses = requests.with_subscriber(subscriber).await;
    assert_eq!(
        statuses,
        (
            StatusCode::NO_CONTENT,
            StatusCode::UNPROCESSABLE_ENTITY,
            StatusCode::INTERNAL_SERVER_ERROR
        )
    );
    let text = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert!(text.contains("/card-charge-returns"), "nothing captured");
    for secret in [order_ref.as_str(), NSU, "QDSLRR", "visa"] {
        assert!(!text.contains(secret), "{secret} in the log: {text}");
    }
}

/// Ticks once, then ends.
struct OneTick(bool);

impl Ticker for OneTick {
    async fn tick(&mut self) -> bool {
        std::mem::take(&mut self.0)
    }
}

/// The server's pruning task takes the old ones away.
#[sqlx::test(migrations = "../../migrations")]
async fn the_pruning_task_deletes_old_returns(pool: PgPool) {
    sqlx::query(
        "INSERT INTO charge_return_attempts (ip, attempted_at)
         VALUES ('198.51.100.1', now() - interval '2 days'),
                ('198.51.100.1', now() - interval '1 minute')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let deps = support::test_state(pool.clone(), ClientIpSource::Peer).identity;
    assert_eq!(AttemptPruner::spawn(deps, OneTick(true)).join().await, 1);
    let (left,): (i64,) = sqlx::query_as("SELECT count(*) FROM charge_return_attempts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 1);
}
