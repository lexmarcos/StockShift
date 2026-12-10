//! `OpenAiPhotoReader` against a fake Responses API on a local port: the
//! request it sends (model, schema with the company's lists, image part,
//! key in the header only) and how it reads answers shaped like the API's
//! docs, including refusals, cut-short answers and errors.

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
use catalog::{
    ModelNetContent, ModelUnit, OpenAiModel, OpenAiPhotoReader, PhotoReadingRequest,
    ProductPhotoReader, ReadField, ReadingError, SecretText,
};
use serde_json::{Value, json};

const COMPLETED: &str = include_str!("fixtures/openai_reading_completed.json");
const KEY: &str = "sk-test-key-123";

/// Named fake of the Responses API: answers every POST with the scripted
/// status and body, and keeps what it was sent.
#[derive(Default)]
struct FakeResponsesApi {
    answer: Mutex<(u16, String)>,
    seen: Mutex<Vec<(HeaderMap, Bytes)>>,
}

async fn respond(
    State(api): State<Arc<FakeResponsesApi>>,
    headers: HeaderMap,
    body: Bytes,
) -> (StatusCode, String) {
    api.seen.lock().unwrap().push((headers, body));
    let (status, body) = api.answer.lock().unwrap().clone();
    (StatusCode::from_u16(status).unwrap(), body)
}

/// Starts the fake on a free port; returns it and a reader pointed at it.
async fn fake_api(status: u16, body: &str) -> (Arc<FakeResponsesApi>, OpenAiPhotoReader) {
    let api = Arc::new(FakeResponsesApi::default());
    *api.answer.lock().unwrap() = (status, body.to_owned());
    let app = Router::new()
        .route("/v1/responses", post(respond))
        .with_state(api.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (api, reader_at(&base))
}

fn reader_at(base: &str) -> OpenAiPhotoReader {
    let model = OpenAiModel {
        name: "gpt-5.4-mini".into(),
        reasoning_effort: "low".into(),
    };
    OpenAiPhotoReader::new(base, SecretText::new(KEY.into()), model).unwrap()
}

fn request() -> PhotoReadingRequest {
    PhotoReadingRequest {
        image: vec![0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3],
        content_type: "image/jpeg",
        brands: vec!["Natura".into(), "O Boticário".into()],
        categories: vec!["Perfumes".into(), "Perfumes > Masculino".into()],
        tags: vec!["Amadeirado".into()],
    }
}

/// `{"status":"completed","output":[{"type":"message","content":[part]}]}`.
fn answer_with(part: Value) -> String {
    json!({ "status": "completed", "error": null, "incomplete_details": null,
            "output": [{ "type": "message", "role": "assistant", "content": [part] }] })
    .to_string()
}

#[tokio::test]
async fn the_request_carries_model_lists_image_and_strict_schema() {
    let (api, reader) = fake_api(200, COMPLETED).await;

    reader.read(&request()).await.unwrap();

    let seen = api.seen.lock().unwrap();
    let (headers, raw) = &seen[0];
    assert_eq!(headers["authorization"], format!("Bearer {KEY}"));
    let body: Value = serde_json::from_slice(raw).unwrap();
    assert_eq!(body["model"], "gpt-5.4-mini");
    assert_eq!(body["reasoning"], json!({ "effort": "low" }));
    assert_eq!(body["store"], false);
    assert!(
        body["instructions"]
            .as_str()
            .unwrap()
            .starts_with("You read photos of beauty")
    );
    let content = &body["input"][0]["content"];
    let lists = content[0]["text"].as_str().unwrap();
    assert!(
        lists.contains(r#"brands: ["Natura","O Boticário"]"#),
        "{lists}"
    );
    assert!(
        lists.contains(r#"categories: ["Perfumes","Perfumes > Masculino"]"#),
        "{lists}"
    );
    assert_eq!(content[1]["type"], "input_image");
    assert_eq!(content[1]["detail"], "high");
    assert_eq!(
        content[1]["image_url"],
        "data:image/jpeg;base64,/9j/4AECAw=="
    );
    let format = &body["text"]["format"];
    assert_eq!(
        (format["type"].as_str(), format["strict"].as_bool()),
        (Some("json_schema"), Some(true))
    );
    let schema = &format["schema"];
    assert_eq!(schema["additionalProperties"], false);
    assert_eq!(
        schema["properties"]["brand"]["enum"],
        json!(["Natura", "O Boticário", null])
    );
    assert_eq!(
        schema["properties"]["category"]["enum"],
        json!(["Perfumes", "Perfumes > Masculino", null])
    );
    assert_eq!(
        schema["properties"]["tags"]["items"]["enum"],
        json!(["Amadeirado"])
    );
    assert_eq!(
        schema["required"].as_array().unwrap().len(),
        schema["properties"].as_object().unwrap().len()
    );
}

/// Structured Outputs answers in schema order: the evidence first.
#[tokio::test]
async fn visible_text_is_the_first_property_in_the_bytes_sent() {
    let (api, reader) = fake_api(200, COMPLETED).await;

    reader.read(&request()).await.unwrap();

    let raw = String::from_utf8(api.seen.lock().unwrap()[0].1.to_vec()).unwrap();
    let properties = raw.find(r#""properties":{"visible_text""#);
    assert!(properties.is_some(), "visible_text is not first: {raw}");
    let order: Vec<usize> = [
        "\"name\":{",
        "\"net_content\":{",
        "\"brand\":{",
        "\"category\":{",
        "\"is_product\":{",
    ]
    .iter()
    .map(|key| raw.find(key).unwrap())
    .collect();
    assert!(order.windows(2).all(|pair| pair[0] < pair[1]), "{order:?}");
}

/// No brand, category or tag yet: no empty enums (the API refuses them).
#[tokio::test]
async fn empty_lists_become_free_strings() {
    let (api, reader) = fake_api(200, COMPLETED).await;
    let mut empty = request();
    empty.brands.clear();
    empty.categories.clear();
    empty.tags.clear();

    reader.read(&empty).await.unwrap();

    let body: Value = serde_json::from_slice(&api.seen.lock().unwrap()[0].1).unwrap();
    let properties = &body["text"]["format"]["schema"]["properties"];
    assert_eq!(properties["brand"], json!({ "type": ["string", "null"] }));
    assert_eq!(
        properties["category"],
        json!({ "type": ["string", "null"] })
    );
    assert_eq!(properties["tags"]["items"], json!({ "type": "string" }));
}

#[tokio::test]
async fn a_completed_answer_is_parsed_from_the_message_text() {
    let (_api, reader) = fake_api(200, COMPLETED).await;

    let reading = reader.read(&request()).await.unwrap();

    assert_eq!(reading.name.as_deref(), Some("Essencial Duo"));
    assert_eq!(
        reading.net_content,
        Some(ModelNetContent {
            amount: 100.0,
            unit: ModelUnit::Ml
        })
    );
    assert_eq!(reading.brand.as_deref(), Some("Natura"));
    assert_eq!(reading.category.as_deref(), Some("Perfumes > Masculino"));
    assert_eq!(reading.uncertain, [ReadField::NetContent]);
    assert_eq!(reading.visible_text.len(), 6);
    assert!(reading.is_product);
}

#[tokio::test]
async fn a_refusal_is_an_error_not_an_empty_product() {
    let refusal = answer_with(json!({ "type": "refusal", "refusal": "I can't help with that." }));
    let (_api, reader) = fake_api(200, &refusal).await;

    let error = reader.read(&request()).await.unwrap_err();

    assert_eq!(
        error,
        ReadingError::Refused("I can't help with that.".into())
    );
}

#[tokio::test]
async fn an_answer_cut_short_is_an_error_with_its_reason() {
    let cut = json!({ "status": "incomplete", "incomplete_details": { "reason": "max_output_tokens" }, "output": [] });
    let (_api, reader) = fake_api(200, &cut.to_string()).await;

    let error = reader.read(&request()).await.unwrap_err();

    assert_eq!(error, ReadingError::Incomplete("max_output_tokens".into()));
}

#[tokio::test]
async fn text_that_breaks_the_schema_is_an_upstream_error() {
    let broken = answer_with(json!({ "type": "output_text", "text": "{\"name\":\"x\"}" }));
    let (_api, reader) = fake_api(200, &broken).await;

    let error = reader.read(&request()).await.unwrap_err();

    assert!(
        matches!(error, ReadingError::Upstream(ref text) if text.contains("schema")),
        "{error:?}"
    );
}

/// OpenAI's own message is kept for the log; the key never is.
#[tokio::test]
async fn an_http_error_keeps_the_api_message_without_the_key() {
    let body = json!({ "error": { "message": "Incorrect API key provided", "type": "invalid_request_error", "param": null, "code": "invalid_api_key" } });
    let (_api, reader) = fake_api(401, &body.to_string()).await;

    let error = reader.read(&request()).await.unwrap_err().to_string();

    assert!(
        error.contains("401") && error.contains("Incorrect API key provided"),
        "{error}"
    );
    assert!(!error.contains(KEY));
    assert!(!format!("{reader:?}").contains(KEY));
}

#[tokio::test]
async fn no_server_is_an_upstream_error() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    drop(listener);

    let error = reader_at(&base).read(&request()).await.unwrap_err();

    assert!(matches!(error, ReadingError::Upstream(_)), "{error:?}");
}
