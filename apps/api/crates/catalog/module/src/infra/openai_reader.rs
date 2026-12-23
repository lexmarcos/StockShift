//! [`ProductPhotoReader`] on OpenAI's Responses API (`POST /v1/responses`),
//! or on OpenRouter's copy of it (`POST /api/v1/responses`: same request,
//! answer and error shapes, plus provider routing).
//! The key and the image never reach a log line: errors carry the HTTP
//! status and the API's own message, at most [`MAX_LOGGED_CHARS`].

use std::fmt;
use std::time::Duration;

use reqwest::header::CONTENT_TYPE;
use serde::Deserialize;

use super::openai_request::{OpenAiModel, ProviderRouting, build_request};
use crate::reading::{
    ModelReading, PhotoReadingRequest, ProductPhotoReader, ReadingError, ReadingFuture,
};
use platform::secret::SecretText;

/// The whole reading, upload included. A phone waits on it.
pub const READING_TIMEOUT: Duration = Duration::from_secs(30);
pub const OPENAI_API_BASE: &str = "https://api.openai.com/v1";
pub const OPENROUTER_API_BASE: &str = "https://openrouter.ai/api/v1";
const MAX_LOGGED_CHARS: usize = 300;

/// Reads photos with a vision model behind a Responses API.
#[derive(Clone)]
pub struct OpenAiPhotoReader {
    client: reqwest::Client,
    url: String,
    key: SecretText,
    model: OpenAiModel,
    routing: Option<ProviderRouting>,
}

impl fmt::Debug for OpenAiPhotoReader {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OpenAiPhotoReader")
            .field("url", &self.url)
            .field("model", &self.model)
            .field("routing", &self.routing)
            .finish_non_exhaustive()
    }
}

impl OpenAiPhotoReader {
    /// `api_base` is [`OPENAI_API_BASE`] in production, a local fake in tests.
    ///
    /// ```ignore
    /// let reader = OpenAiPhotoReader::new(OPENAI_API_BASE, key, model)?;
    /// ```
    pub fn new(api_base: &str, key: SecretText, model: OpenAiModel) -> Result<Self, ReadingError> {
        Self::build(api_base, key, model, None)
    }

    /// The same reader on OpenRouter: every request only goes to providers
    /// that honour the JSON schema and keep no data
    /// ([`ProviderRouting::STRICT_AND_PRIVATE`]). `api_base` is
    /// [`OPENROUTER_API_BASE`] in production, a local fake in tests.
    ///
    /// ```ignore
    /// let reader = OpenAiPhotoReader::openrouter(OPENROUTER_API_BASE, key, model)?;
    /// ```
    pub fn openrouter(
        api_base: &str,
        key: SecretText,
        model: OpenAiModel,
    ) -> Result<Self, ReadingError> {
        Self::build(
            api_base,
            key,
            model,
            Some(ProviderRouting::STRICT_AND_PRIVATE),
        )
    }

    fn build(
        api_base: &str,
        key: SecretText,
        model: OpenAiModel,
        routing: Option<ProviderRouting>,
    ) -> Result<Self, ReadingError> {
        let client = reqwest::Client::builder()
            .timeout(READING_TIMEOUT)
            .build()
            .map_err(|error| ReadingError::Upstream(format!("http client: {error}")))?;
        Ok(Self {
            client,
            url: format!("{}/responses", api_base.trim_end_matches('/')),
            key,
            model,
            routing,
        })
    }

    async fn call(&self, request: &PhotoReadingRequest) -> Result<ModelReading, ReadingError> {
        let response = self
            .client
            .post(&self.url)
            .bearer_auth(self.key.expose())
            .header(CONTENT_TYPE, "application/json")
            .body(build_request(&self.model, self.routing, request))
            .send()
            .await
            .map_err(transport_error)?;
        let status = response.status();
        let body = response.bytes().await.map_err(transport_error)?;
        if !status.is_success() {
            return Err(ReadingError::Upstream(format!(
                "HTTP {status}: {}",
                api_error_message(&body)
            )));
        }
        parse_response(&body)
    }
}

impl ProductPhotoReader for OpenAiPhotoReader {
    fn read<'a>(&'a self, request: &'a PhotoReadingRequest) -> ReadingFuture<'a> {
        Box::pin(self.call(request))
    }
}

fn transport_error(error: reqwest::Error) -> ReadingError {
    if error.is_timeout() {
        return ReadingError::Timeout(READING_TIMEOUT.as_secs());
    }
    ReadingError::Upstream(error.without_url().to_string())
}

/// `{"error": {"message": …}}`, OpenAI's and OpenRouter's error shape (only
/// `message` is read: OpenRouter's `code` is a number or a string); anything
/// else is reported by its length only (it could echo the request).
fn api_error_message(body: &[u8]) -> String {
    #[derive(Deserialize)]
    struct Envelope {
        error: ApiError,
    }
    match serde_json::from_slice::<Envelope>(body) {
        Ok(envelope) => shorten(&envelope.error.message),
        Err(_) => format!("unreadable error body ({} bytes)", body.len()),
    }
}

fn shorten(text: &str) -> String {
    text.chars().take(MAX_LOGGED_CHARS).collect()
}

#[derive(Debug, Deserialize)]
struct ApiError {
    message: String,
}

#[derive(Debug, Deserialize)]
struct ResponseBody {
    status: String,
    #[serde(default)]
    incomplete_details: Option<IncompleteDetails>,
    #[serde(default)]
    error: Option<ApiError>,
    #[serde(default)]
    output: Vec<OutputItem>,
}

#[derive(Debug, Deserialize)]
struct IncompleteDetails {
    reason: Option<String>,
}

/// Reasoning items and anything newer are skipped.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum OutputItem {
    Message {
        content: Vec<ContentPart>,
    },
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ContentPart {
    OutputText {
        text: String,
    },
    Refusal {
        refusal: String,
    },
    #[serde(other)]
    Other,
}

/// The reading in a Responses API answer: the first message's text,
/// parsed against the schema. A refusal or a cut-short answer is an error
/// (the client says "fill it by hand"), never a half-read product.
///
/// ```ignore
/// let reading = parse_response(&body)?;
/// ```
pub(crate) fn parse_response(body: &[u8]) -> Result<ModelReading, ReadingError> {
    let response: ResponseBody = serde_json::from_slice(body)
        .map_err(|error| ReadingError::Upstream(format!("unexpected response shape: {error}")))?;
    check_status(&response)?;
    let parts = response.output.into_iter().flat_map(|item| match item {
        OutputItem::Message { content } => content,
        OutputItem::Other => Vec::new(),
    });
    for part in parts {
        match part {
            ContentPart::OutputText { text } => return parse_reading(&text),
            ContentPart::Refusal { refusal } => {
                return Err(ReadingError::Refused(shorten(&refusal)));
            }
            ContentPart::Other => {}
        }
    }
    Err(ReadingError::Upstream(
        "the response has no output text".to_owned(),
    ))
}

fn check_status(response: &ResponseBody) -> Result<(), ReadingError> {
    match response.status.as_str() {
        "completed" => Ok(()),
        "incomplete" => {
            let reason = response
                .incomplete_details
                .as_ref()
                .and_then(|d| d.reason.clone());
            Err(ReadingError::Incomplete(
                reason.unwrap_or_else(|| "no reason given".into()),
            ))
        }
        other => Err(ReadingError::Upstream(format!(
            "response status {other}: {}",
            response
                .error
                .as_ref()
                .map_or("no error message", |e| e.message.as_str())
        ))),
    }
}

fn parse_reading(text: &str) -> Result<ModelReading, ReadingError> {
    serde_json::from_str(text).map_err(|error| {
        ReadingError::Upstream(format!("output text does not follow the schema: {error}"))
    })
}
