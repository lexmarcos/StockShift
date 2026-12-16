//! `InfinitePayLinks` against a fake checkout API on a local port (the real
//! one has no sandbox: every call makes a real link): the exact request it
//! sends, the addresses it accepts, and how it reads a refusal without
//! keeping anything of the request.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use kernel::Money;
use platform::secret::SecretText;
use sales::{GatewayError, InfinitePayLinks, InfinitePaySettings, LinkOrder, PaymentLinkGateway};
use sales_domain::OrderRef;
use time::{Date, Month};

const KEY: &str = "ip-test-key-123";
const REF: &str = "ss-2222222222222222222";
const GIVEN: &str = r#"{"url":"https://checkout.infinitepay.com.br/loja-da-ana?lenc=G4x"}"#;

/// Named fake of `POST /links`: answers with the scripted status and body,
/// and keeps what it was sent.
#[derive(Default)]
struct FakeCheckoutApi {
    answer: Mutex<(u16, String)>,
    seen: Mutex<Vec<(HeaderMap, Bytes)>>,
}

async fn respond(
    State(api): State<Arc<FakeCheckoutApi>>,
    headers: HeaderMap,
    body: Bytes,
) -> (StatusCode, HeaderMap, String) {
    api.seen.lock().unwrap().push((headers, body));
    let (status, body) = api.answer.lock().unwrap().clone();
    let mut headers = HeaderMap::new();
    headers.insert("location", "/links".parse().unwrap());
    (StatusCode::from_u16(status).unwrap(), headers, body)
}

fn gateway_at(base: &str, webhook_url: Option<&str>) -> InfinitePayLinks {
    let settings = InfinitePaySettings {
        api_key: SecretText::new(KEY.to_owned()),
        handle: "loja-da-ana".to_owned(),
        webhook_url: webhook_url.map(str::to_owned),
    };
    InfinitePayLinks::new(base, settings).unwrap()
}

/// Starts the fake on a free port; returns it and its address.
async fn fake_api(status: u16, body: &str) -> (Arc<FakeCheckoutApi>, String) {
    let api = Arc::new(FakeCheckoutApi::default());
    *api.answer.lock().unwrap() = (status, body.to_owned());
    let app = Router::new()
        .route("/links", post(respond))
        .with_state(api.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (api, base)
}

fn order() -> LinkOrder {
    let day = Date::from_calendar_date(2026, Month::December, 17).unwrap();
    LinkOrder {
        order_ref: OrderRef::parse(REF).unwrap(),
        total: Money::from_cents(25_000).unwrap(),
        description: "Kaiak Aventura 100 ml e mais 2".to_owned(),
        valid_until: day
            .with_hms_micro(15, 4, 5, 987_654)
            .unwrap()
            .assume_utc()
            .to_offset(time::UtcOffset::from_hms(-3, 0, 0).unwrap()),
    }
}

#[tokio::test]
async fn the_request_is_byte_for_byte_the_same_every_time() {
    let (api, base) = fake_api(200, GIVEN).await;
    let gateway = gateway_at(&base, None);

    let url = gateway.create_link(&order()).await.unwrap();
    gateway.create_link(&order()).await.unwrap();

    assert_eq!(
        url.as_str(),
        "https://checkout.infinitepay.com.br/loja-da-ana?lenc=G4x"
    );
    let seen = api.seen.lock().unwrap();
    for (headers, body) in seen.iter() {
        assert_eq!(headers["x-api-key"], KEY);
        assert_eq!(headers["content-type"], "application/json");
        assert_eq!(
            std::str::from_utf8(body).unwrap(),
            r#"{"handle":"loja-da-ana","items":[{"quantity":1,"price":25000,"description":"Kaiak Aventura 100 ml e mais 2"}],"order_nsu":"ss-2222222222222222222","options":{"single_payment":true,"valid_until":"2026-12-17T15:04:05Z"}}"#
        );
    }
    assert_eq!(seen.len(), 2);
}

#[tokio::test]
async fn a_webhook_is_sent_only_when_configured() {
    let (api, base) = fake_api(201, GIVEN).await;
    let hook = "https://api.loja.test/payment-link-notices";
    gateway_at(&base, Some(hook))
        .create_link(&order())
        .await
        .unwrap();
    let sent: serde_json::Value = serde_json::from_slice(&api.seen.lock().unwrap()[0].1).unwrap();
    assert_eq!(sent["webhook_url"], hook);
}

/// What InfinitePay says, and what of it is kept for the log.
#[tokio::test]
async fn a_refusal_keeps_its_status_and_code_and_nothing_sent() {
    let refused = |said: &str| GatewayError::Refused(said.to_owned());
    let unavailable = |said: &str| GatewayError::Unavailable(said.to_owned());
    let echo = format!(r#"{{"message":"{REF} of loja-da-ana with {KEY}","error":"Bad Request"}}"#);
    let echoed = format!("HTTP 400, no known error code ({} bytes)", echo.len());
    for (status, body, expected) in [
        (
            403,
            r#"{"error":"external_checkout_not_enabled"}"#,
            refused("HTTP 403, code external_checkout_not_enabled"),
        ),
        (
            422,
            r#"{"error":{"code":"invalid_handle","message":"x"}}"#,
            refused("HTTP 422, code invalid_handle"),
        ),
        (400, echo.as_str(), refused(&echoed)),
        (401, "", refused("HTTP 401, no known error code (0 bytes)")),
        (
            429,
            r#"{"code":"too_many_requests"}"#,
            unavailable("HTTP 429, code too_many_requests"),
        ),
        (
            408,
            "",
            unavailable("HTTP 408, no known error code (0 bytes)"),
        ),
        (
            502,
            "<html>",
            unavailable("HTTP 502, no known error code (6 bytes)"),
        ),
        (
            302,
            "",
            unavailable("HTTP 302, no known error code (0 bytes)"),
        ),
    ] {
        let (api, base) = fake_api(status, body).await;
        let error = gateway_at(&base, None).create_link(&order()).await;
        assert_eq!(error.unwrap_err(), expected, "{status} {body}");
        assert_eq!(api.seen.lock().unwrap().len(), 1, "no redirect, no retry");
    }
}

/// A success that isn't a page of InfinitePay's is no link, and is not shown.
#[tokio::test]
async fn an_answer_without_a_page_of_theirs_is_no_link() {
    for body in [
        "",
        "{}",
        r#"{"url":null}"#,
        r#"{"url":""}"#,
        r#"{"url":"http://checkout.infinitepay.com.br/loja"}"#,
        r#"{"url":"https://evilinfinitepay.io/loja"}"#,
        r#"{"url":"https://phishing.test/loja"}"#,
    ] {
        let (_api, base) = fake_api(200, body).await;
        let error = gateway_at(&base, None).create_link(&order()).await;
        let error = error.unwrap_err();
        assert!(matches!(error, GatewayError::Unavailable(_)), "{body}");
        assert!(!error.to_string().contains("loja"), "{error}");
    }
}

#[tokio::test]
async fn no_server_is_unavailable_and_nothing_shows_the_key() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let gateway = gateway_at(&base, None);

    let error = gateway.create_link(&order()).await.unwrap_err();

    assert!(matches!(error, GatewayError::Unavailable(_)), "{error:?}");
    let shown = format!("{error} {error:?} {gateway:?} {:?}", order());
    assert!(!shown.contains(KEY) && !shown.contains(REF), "{shown}");
}
