//! `POST /catalog/photo-readings`: the model's answer (a named fake reader)
//! checked against the catalog's rules and the company's names, the file
//! checks, the per-company limit, and what the client sees when reading is
//! off or the model fails. Plus the pruning task deleting old reading rows.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};

use ::catalog::{
    ModelReading, PhotoReadingRequest, ProductPhotoReader, ReadField, ReadingError, ReadingFuture,
};
use axum::Router;
use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Request, StatusCode, header};
use platform::client_ip::ClientIpSource;
use serde_json::{Value, json};
use sqlx::PgPool;
use stockshift_server::app::router;
use stockshift_server::workers::{AttemptPruner, Ticker};
use tokio::sync::mpsc;

mod support;

use support::catalog::{Shop, expect, id_of, post, shop};
use support::client::{Reply, send};
use support::photos::png;
use support::{CLIENT_IP, WEB_ORIGIN, test_state};

const VALID_EAN: &str = "4006381333931";

/// Named fake of the reader port: answers with the scripted reading or
/// error, and keeps every request it was given.
#[derive(Debug)]
struct ScriptedPhotoReader {
    answer: Result<ModelReading, ReadingError>,
    requests: Mutex<Vec<PhotoReadingRequest>>,
}

impl ScriptedPhotoReader {
    fn answering(answer: Result<ModelReading, ReadingError>) -> Arc<Self> {
        Arc::new(Self {
            answer,
            requests: Mutex::new(Vec::new()),
        })
    }

    fn calls(&self) -> usize {
        self.requests.lock().unwrap().len()
    }
}

impl ProductPhotoReader for ScriptedPhotoReader {
    fn read<'a>(&'a self, request: &'a PhotoReadingRequest) -> ReadingFuture<'a> {
        self.requests.lock().unwrap().push(request.clone());
        let answer = self.answer.clone();
        Box::pin(async move { answer })
    }
}

fn app_with(pool: PgPool, reader: Option<Arc<ScriptedPhotoReader>>) -> Router {
    let mut state = test_state(pool, ClientIpSource::Peer);
    state.catalog.photo_reader = reader.map(|r| r as Arc<dyn ProductPhotoReader>);
    let peer = SocketAddr::new(IpAddr::from(CLIENT_IP), 40_000);
    router(state).layer(MockConnectInfo(peer))
}

/// `POST /catalog/photo-readings` with `bytes` in multipart field `field`.
async fn read_photo(app: &Router, cookie: &str, field: &str, bytes: &[u8]) -> Reply {
    let boundary = "reading-boundary";
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"p.jpg\"\r\n\
         Content-Type: image/jpeg\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let request = Request::post("/catalog/photo-readings")
        .header(header::ORIGIN, WEB_ORIGIN)
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .header(header::COOKIE, cookie)
        .body(Body::from(body))
        .unwrap();
    send(app, request).await
}

/// The bottle from the prompt's example, read perfectly.
fn essencial_duo() -> ModelReading {
    ModelReading {
        visible_text: vec![
            "natura".into(),
            "ESSENCIAL".into(),
            "DUO".into(),
            "100 ml".into(),
        ],
        name: Some(" Essencial Duo ".into()),
        net_content_text: Some("100 ml".into()),
        net_content_amount: Some(100.0),
        net_content_unit: Some("ml".into()),
        brand: Some("Natura".into()),
        brand_on_label: Some("Natura".into()),
        product_type: Some("Deo Parfum".into()),
        audience: Some("masculino".into()),
        category: Some("Perfumes > Masculino".into()),
        tags: vec!["Amadeirado".into()],
        description: Some("Deo parfum masculino, família olfativa amadeirada.".into()),
        barcode: Some("400 6381 333931".into()),
        uncertain: vec![ReadField::NetContent, ReadField::Audience],
        is_product: true,
    }
}

/// Natura, Perfumes › Masculino and the tag Amadeirado; returns their ids.
async fn names(app: &Router, cookie: &str) -> (String, String, String) {
    let natura = expect(
        &post(app, cookie, "/catalog/brands", json!({ "name": "Natura" })).await,
        StatusCode::CREATED,
    );
    let perfumes = expect(
        &post(
            app,
            cookie,
            "/catalog/categories",
            json!({ "name": "Perfumes" }),
        )
        .await,
        StatusCode::CREATED,
    );
    let men = json!({ "name": "Masculino", "parent_id": perfumes["id"] });
    let men = expect(
        &post(app, cookie, "/catalog/categories", men).await,
        StatusCode::CREATED,
    );
    let product = json!({ "name": "Kaiak", "tags": ["Amadeirado"], "variants": [{ "sale_price_cents": 100 }] });
    let product = expect(
        &post(app, cookie, "/catalog/products", product).await,
        StatusCode::CREATED,
    );
    (
        id_of(&natura),
        id_of(&men),
        product["tags"][0]["id"].as_str().unwrap().to_owned(),
    )
}

async fn setup(
    pool: PgPool,
    answer: Result<ModelReading, ReadingError>,
) -> (Router, Shop, Arc<ScriptedPhotoReader>) {
    let reader = ScriptedPhotoReader::answering(answer);
    let app = app_with(pool, Some(reader.clone()));
    let acme = shop(&app, "acme").await;
    (app, acme, reader)
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_good_reading_fills_every_field_with_the_companys_ids(pool: PgPool) {
    let (app, acme, reader) = setup(pool, Ok(essencial_duo())).await;
    let (natura, men, woody) = names(&app, &acme.owner).await;

    let reading = expect(
        &read_photo(&app, &acme.operator, "photo", &png(64, 48)).await,
        StatusCode::OK,
    );

    assert_eq!(
        reading,
        json!({
            "name": "Essencial Duo", "net_content": { "amount_tenths": 1000, "unit": "ml" }, "brand_id": natura, "brand_on_label": null,
            "category_id": men, "tag_ids": [woody],
            "description": "Deo parfum masculino, família olfativa amadeirada.",
            "barcode": VALID_EAN, "uncertain": ["net_content"],
        })
    );
    let requests = reader.requests.lock().unwrap();
    assert_eq!(requests[0].content_type, "image/png");
    assert_eq!(requests[0].brands, ["Natura"]);
    assert_eq!(requests[0].categories, ["Perfumes > Masculino", "Perfumes"]);
    assert_eq!(requests[0].tags, ["Amadeirado"]);
}

/// Wrong is worse than empty: each value that breaks a rule is dropped,
/// and so is its "uncertain" hint.
#[sqlx::test(migrations = "../../migrations")]
async fn values_that_break_the_catalogs_rules_are_dropped(pool: PgPool) {
    let broken = ModelReading {
        name: Some("Essencial\nDuo".into()),
        net_content_amount: Some(3.0),
        net_content_unit: Some("un".into()),
        brand: None,
        brand_on_label: None,
        category: Some("Perfumes > Feminino".into()),
        tags: vec!["Cítrico".into()],
        description: Some("x".repeat(2100)),
        barcode: Some("4006381333932".into()),
        uncertain: vec![ReadField::Name, ReadField::Barcode, ReadField::Description],
        ..essencial_duo()
    };
    let (app, acme, _reader) = setup(pool, Ok(broken)).await;
    names(&app, &acme.owner).await;

    let reading = expect(
        &read_photo(&app, &acme.owner, "photo", &png(8, 8)).await,
        StatusCode::OK,
    );

    assert_eq!(reading["name"], Value::Null);
    assert_eq!(reading["net_content"], Value::Null);
    assert_eq!(reading["brand_id"], Value::Null);
    assert_eq!(reading["category_id"], Value::Null);
    assert_eq!(reading["tag_ids"], json!([]));
    assert_eq!(reading["barcode"], Value::Null);
    assert_eq!(
        reading["description"].as_str().unwrap().chars().count(),
        2000
    );
    assert_eq!(reading["uncertain"], json!(["description"]));
}

/// The model arguing with itself (seen on a real photo) stays out of the form.
#[sqlx::test(migrations = "../../migrations")]
async fn a_remark_about_the_photo_is_not_a_description(pool: PgPool) {
    let remark = ModelReading {
        net_content_amount: None,
        net_content_unit: None,
        description: Some("100 ml? Não — nada além do nome está legível.".into()),
        uncertain: vec![ReadField::Description],
        ..essencial_duo()
    };
    let (app, acme, _reader) = setup(pool, Ok(remark)).await;

    let reading = expect(
        &read_photo(&app, &acme.owner, "photo", &png(8, 8)).await,
        StatusCode::OK,
    );

    assert_eq!(reading["name"], "Essencial Duo");
    assert_eq!(reading["description"], Value::Null);
    assert_eq!(reading["net_content"], Value::Null);
    assert_eq!(reading["uncertain"], json!([]));
}

/// A brand she doesn't have comes back as printed, so the form can say so;
/// one she has, spelled in another case, is matched.
#[sqlx::test(migrations = "../../migrations")]
async fn an_unknown_brand_is_returned_as_printed(pool: PgPool) {
    let eudora = ModelReading {
        brand: None,
        brand_on_label: Some(" Eudora ".into()),
        ..essencial_duo()
    };
    let (app, acme, _reader) = setup(pool.clone(), Ok(eudora)).await;
    let (natura, _, _) = names(&app, &acme.owner).await;

    let reading = expect(
        &read_photo(&app, &acme.owner, "photo", &png(8, 8)).await,
        StatusCode::OK,
    );
    assert_eq!(
        (
            reading["brand_id"].clone(),
            reading["brand_on_label"].clone()
        ),
        (Value::Null, json!("Eudora"))
    );

    let lowercase = ModelReading {
        brand: None,
        brand_on_label: Some("NATURA".into()),
        ..essencial_duo()
    };
    let reader = ScriptedPhotoReader::answering(Ok(lowercase));
    let same_db = app_with(pool, Some(reader));
    let reading = expect(
        &read_photo(&same_db, &acme.owner, "photo", &png(8, 8)).await,
        StatusCode::OK,
    );
    assert_eq!(
        (
            reading["brand_id"].clone(),
            reading["brand_on_label"].clone()
        ),
        (json!(natura), Value::Null)
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_photo_that_is_not_a_product_fills_nothing(pool: PgPool) {
    let selfie = ModelReading {
        is_product: false,
        ..essencial_duo()
    };
    let (app, acme, _reader) = setup(pool, Ok(selfie)).await;
    names(&app, &acme.owner).await;

    let reading = expect(
        &read_photo(&app, &acme.owner, "photo", &png(8, 8)).await,
        StatusCode::OK,
    );

    let empty = json!({ "name": null, "net_content": null, "brand_id": null, "brand_on_label": null, "category_id": null,
                        "tag_ids": [], "description": null, "barcode": null, "uncertain": [] });
    assert_eq!(reading, empty);
}

/// No OPENAI_API_KEY: a fixed detail the web recognizes to hide the feature.
#[sqlx::test(migrations = "../../migrations")]
async fn without_a_configured_reader_the_answer_is_503(pool: PgPool) {
    let app = app_with(pool, None);
    let acme = shop(&app, "acme").await;

    let reply = read_photo(&app, &acme.owner, "photo", &png(8, 8)).await;

    assert_eq!(
        reply.status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        reply.body
    );
    assert_eq!(reply.json()["detail"], ::catalog::READING_NOT_CONFIGURED);
    assert_eq!(
        ::catalog::READING_NOT_CONFIGURED,
        "photo reading is not configured"
    );
}

/// The cause (which may quote OpenAI) goes to the log, not to the client.
#[sqlx::test(migrations = "../../migrations")]
async fn a_failed_or_refused_reading_is_a_502_with_a_fixed_detail(pool: PgPool) {
    let failures = [
        ReadingError::Timeout(30),
        ReadingError::Refused("I can't help with that".into()),
        ReadingError::Upstream("HTTP 401: Incorrect API key provided: sk-abc".into()),
    ];
    for (n, failure) in failures.into_iter().enumerate() {
        let app = app_with(
            pool.clone(),
            Some(ScriptedPhotoReader::answering(Err(failure))),
        );
        let company = shop(&app, &format!("acme{n}")).await;
        let reply = read_photo(&app, &company.owner, "photo", &png(8, 8)).await;
        assert_eq!(reply.status, StatusCode::BAD_GATEWAY, "{}", reply.body);
        assert_eq!(
            reply.json()["detail"],
            "an upstream service failed; try again"
        );
        assert!(!reply.body.contains("sk-abc"));
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_sixty_first_reading_in_an_hour_is_refused_before_the_model(pool: PgPool) {
    let (app, acme, reader) = setup(pool.clone(), Ok(essencial_duo())).await;
    sqlx::query(
        "INSERT INTO photo_readings (tenant_id)
         SELECT u.tenant_id FROM users u, generate_series(1, $1) WHERE u.email = 'owner@acme.test'",
    )
    .bind(::catalog::PHOTO_READINGS_PER_WINDOW - 1)
    .execute(&pool)
    .await
    .unwrap();
    let last = read_photo(&app, &acme.owner, "photo", &png(8, 8)).await;
    assert_eq!(last.status, StatusCode::OK, "{}", last.body);

    let limited = read_photo(&app, &acme.owner, "photo", &png(8, 8)).await;

    assert_eq!(
        limited.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        limited.body
    );
    assert_eq!(limited.headers[header::RETRY_AFTER], "3600");
    assert_eq!(reader.calls(), 1, "the refused reading reached the model");
}

#[sqlx::test(migrations = "../../migrations")]
async fn reading_needs_catalog_manage(pool: PgPool) {
    let (app, acme, reader) = setup(pool, Ok(essencial_duo())).await;

    let reply = read_photo(&app, &acme.seller, "photo", &png(8, 8)).await;

    assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);
    assert_eq!(reader.calls(), 0);
}

/// Same file rules as uploads, checked before the model or the limit.
#[sqlx::test(migrations = "../../migrations")]
async fn files_are_checked_before_anything_is_spent(pool: PgPool) {
    let (app, acme, reader) = setup(pool.clone(), Ok(essencial_duo())).await;
    let mut too_big = png(8, 8);
    too_big.resize(5 * 1024 * 1024 + 1, 0);

    let big = read_photo(&app, &acme.owner, "photo", &too_big).await;
    let text = read_photo(&app, &acme.owner, "photo", b"just some text").await;
    let unnamed = read_photo(&app, &acme.owner, "file", &png(8, 8)).await;

    assert_eq!(big.status, StatusCode::PAYLOAD_TOO_LARGE, "{}", big.body);
    assert_eq!(
        text.status,
        StatusCode::UNSUPPORTED_MEDIA_TYPE,
        "{}",
        text.body
    );
    assert_eq!(
        text.json()["detail"],
        "photo must be a JPEG, PNG or WebP image"
    );
    assert_eq!(
        unnamed.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        unnamed.body
    );
    assert_eq!(reader.calls(), 0);
    let (rows,): (i64,) = sqlx::query_as("SELECT count(*) FROM photo_readings")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0, "a refused file counted toward the limit");
}

/// Ticks when the test sends; ends when the test drops the sender.
struct ChannelTicker(mpsc::UnboundedReceiver<()>);

impl Ticker for ChannelTicker {
    async fn tick(&mut self) -> bool {
        self.0.recv().await.is_some()
    }
}

/// The server's pruning task also deletes reading rows past the retention.
#[sqlx::test(migrations = "../../migrations")]
async fn the_pruning_task_deletes_old_photo_readings(pool: PgPool) {
    let app = app_with(pool.clone(), None);
    shop(&app, "acme").await;
    for age in ["2 days", "1 minute"] {
        sqlx::query(
            "INSERT INTO photo_readings (tenant_id, read_at)
             SELECT tenant_id, now() - $1::interval FROM users WHERE email = 'owner@acme.test'",
        )
        .bind(age)
        .execute(&pool)
        .await
        .unwrap();
    }
    let (tick, ticks) = mpsc::unbounded_channel();
    let pruner = AttemptPruner::spawn(
        test_state(pool.clone(), ClientIpSource::Peer).identity,
        ChannelTicker(ticks),
    );

    tick.send(()).unwrap();
    drop(tick);

    assert_eq!(pruner.join().await, 1);
    let (rows,): (i64,) = sqlx::query_as("SELECT count(*) FROM photo_readings")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 1);
}
