//! [`PaymentLinkGateway`] on InfinitePay's checkout API (`POST /links`,
//! infinitepay.io/checkout-documentacao). The API has no sandbox: every
//! call makes a real link, so tests point it at a local fake. Neither the
//! key, the request nor the answer reaches a log: errors carry the HTTP
//! status and, when there is one, an error code of plain lowercase words.

use std::fmt;
use std::time::Duration;

use platform::secret::SecretText;
use reqwest::StatusCode;
use reqwest::header::CONTENT_TYPE;
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

use crate::gateway::{CheckoutUrl, GatewayError, GatewayFuture, LinkOrder, PaymentLinkGateway};

pub const INFINITEPAY_API_BASE: &str = "https://api.checkout.infinitepay.io";
/// A seller waits on it.
pub const LINK_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_ERROR_CODE_CHARS: usize = 60;

/// The account's side of every request.
#[derive(Debug, Clone)]
pub struct InfinitePaySettings {
    pub api_key: SecretText,
    /// The account's InfiniteTag, without the `$`.
    pub handle: String,
    /// Where InfinitePay tells of a payment; `None` = the seller confirms.
    pub webhook_url: Option<String>,
}

/// Makes links in one InfinitePay account.
#[derive(Clone)]
pub struct InfinitePayLinks {
    client: reqwest::Client,
    url: String,
    settings: InfinitePaySettings,
}

impl fmt::Debug for InfinitePayLinks {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InfinitePayLinks")
            .field("url", &self.url)
            .finish_non_exhaustive()
    }
}

impl InfinitePayLinks {
    /// `api_base` is [`INFINITEPAY_API_BASE`] in production, a local fake in
    /// tests.
    ///
    /// ```ignore
    /// let gateway = InfinitePayLinks::new(INFINITEPAY_API_BASE, settings)?;
    /// ```
    pub fn new(api_base: &str, settings: InfinitePaySettings) -> Result<Self, GatewayError> {
        let client = reqwest::Client::builder()
            .timeout(LINK_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| GatewayError::Unavailable(format!("http client: {error}")))?;
        Ok(Self {
            client,
            url: format!("{}/links", api_base.trim_end_matches('/')),
            settings,
        })
    }

    async fn call(&self, order: &LinkOrder) -> Result<CheckoutUrl, GatewayError> {
        let body = request_body(&self.settings, order)?;
        let response = self
            .client
            .post(&self.url)
            .header("X-Api-Key", self.settings.api_key.expose())
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .map_err(transport_error)?;
        let status = response.status();
        let answer = response.bytes().await.map_err(transport_error)?;
        if !status.is_success() {
            return Err(refusal(status, &answer));
        }
        read_url(&answer)
    }
}

impl PaymentLinkGateway for InfinitePayLinks {
    fn create_link<'a>(&'a self, order: &'a LinkOrder) -> GatewayFuture<'a> {
        Box::pin(self.call(order))
    }
}

#[derive(Serialize)]
struct LinkRequest<'a> {
    handle: &'a str,
    items: [LinkItem<'a>; 1],
    order_nsu: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    webhook_url: Option<&'a str>,
    options: LinkOptions,
}

/// The whole purchase as one item: the discount is on the total, and what
/// InfinitePay says was paid is compared with it.
#[derive(Serialize)]
struct LinkItem<'a> {
    quantity: u8,
    /// In cents.
    price: i64,
    description: &'a str,
}

#[derive(Serialize)]
struct LinkOptions {
    /// Without it a link can be paid again and again.
    single_payment: bool,
    #[serde(with = "time::serde::rfc3339")]
    valid_until: OffsetDateTime,
}

fn request_body(
    settings: &InfinitePaySettings,
    order: &LinkOrder,
) -> Result<Vec<u8>, GatewayError> {
    let valid_until = order.valid_until.to_offset(time::UtcOffset::UTC);
    let request = LinkRequest {
        handle: &settings.handle,
        items: [LinkItem {
            quantity: 1,
            price: order.total.cents(),
            description: &order.description,
        }],
        order_nsu: order.order_ref.as_str(),
        webhook_url: settings.webhook_url.as_deref(),
        options: LinkOptions {
            single_payment: true,
            // Whole seconds, rounded down: never valid past our deadline.
            valid_until: valid_until.replace_nanosecond(0).unwrap_or(valid_until),
        },
    };
    serde_json::to_vec(&request)
        .map_err(|error| GatewayError::Unavailable(format!("could not build the request: {error}")))
}

fn transport_error(error: reqwest::Error) -> GatewayError {
    if error.is_timeout() {
        return GatewayError::Unavailable(format!("no answer within {} s", LINK_TIMEOUT.as_secs()));
    }
    GatewayError::Unavailable(error.without_url().to_string())
}

/// 4xx = no, but for the two that mean "later" (408, 429).
fn refusal(status: StatusCode, answer: &[u8]) -> GatewayError {
    let said = format!("HTTP {}, {}", status.as_u16(), error_code(answer));
    let later = matches!(
        status,
        StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
    );
    match status.is_client_error() && !later {
        true => GatewayError::Refused(said),
        false => GatewayError::Unavailable(said),
    }
}

/// InfinitePay's error shapes are undocumented but for codes like
/// `external_checkout_not_enabled`: one found under the usual names is
/// kept; anything else could echo the request, so only its size is.
fn error_code(answer: &[u8]) -> String {
    let body: serde_json::Value = serde_json::from_slice(answer).unwrap_or_default();
    let named = [
        "/error",
        "/code",
        "/error/code",
        "/error_code",
        "/message",
        "/errors/0/code",
    ];
    let code = named
        .iter()
        .filter_map(|path| body.pointer(path)?.as_str())
        .find(|code| is_code(code));
    match code {
        Some(code) => format!("code {code}"),
        None => format!("no known error code ({} bytes)", answer.len()),
    }
}

/// Words of lowercase letters joined by underscores: no reference (digits
/// and a hyphen), address or name has that shape.
fn is_code(text: &str) -> bool {
    text.len() <= MAX_ERROR_CODE_CHARS
        && text.contains('_')
        && text.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
}

#[derive(Deserialize)]
struct LinkAnswer {
    url: String,
}

fn read_url(answer: &[u8]) -> Result<CheckoutUrl, GatewayError> {
    let Ok(LinkAnswer { url }) = serde_json::from_slice(answer) else {
        return Err(GatewayError::Unavailable(format!(
            "an answer without a url ({} bytes)",
            answer.len()
        )));
    };
    CheckoutUrl::parse(&url).ok_or_else(|| {
        GatewayError::Unavailable(format!(
            "the url it gave is not an InfinitePay https address ({} characters)",
            url.len()
        ))
    })
}
