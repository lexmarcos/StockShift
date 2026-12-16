//! Port for payment links: InfinitePay's checkout API gives a page where a
//! customer pays an amount we name. Sales owns it; the server picks the
//! adapter ([`crate::InfinitePayLinks`] when an API key is configured, none
//! otherwise) and the one company whose money it is.

use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use kernel::{Money, TenantId};
use sales_domain::OrderRef;
use time::OffsetDateTime;

/// What InfinitePay is asked to charge. Always the same for one link, since
/// it is read from the stored row: asking twice must not make a second one.
#[derive(Clone, PartialEq, Eq)]
pub struct LinkOrder {
    pub order_ref: OrderRef,
    pub total: Money,
    /// What the customer reads on InfinitePay's page.
    pub description: String,
    pub valid_until: OffsetDateTime,
}

impl fmt::Debug for LinkOrder {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("LinkOrder([REDACTED])")
    }
}

const MAX_URL_CHARS: usize = 2_048;
/// Where InfinitePay's pages live, subdomains included.
const CHECKOUT_DOMAINS: [&str; 2] = ["infinitepay.com.br", "infinitepay.io"];

/// The address of a link's page: https, on InfinitePay's own hosts. It is
/// sent to customers, so nothing else an answer carries is ever stored.
/// Mirrors `sales_checkout_url_is_valid` (migration 0026).
#[derive(Clone, PartialEq, Eq)]
pub struct CheckoutUrl(String);

impl CheckoutUrl {
    /// `None` for anything but a plain https address there (no user, no
    /// port), at most 2,048 characters once normalized.
    ///
    /// ```
    /// use sales::CheckoutUrl;
    /// assert!(CheckoutUrl::parse("https://checkout.infinitepay.com.br/loja?lenc=x").is_some());
    /// assert!(CheckoutUrl::parse("https://evilinfinitepay.io/loja").is_none());
    /// assert!(CheckoutUrl::parse("http://checkout.infinitepay.com.br/loja").is_none());
    /// ```
    pub fn parse(raw: &str) -> Option<Self> {
        let url = url::Url::parse(raw).ok()?;
        let plain = url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none();
        let host = url.host_str().filter(|_| plain)?;
        let ours = CHECKOUT_DOMAINS.iter().any(|domain| {
            let sub = host.strip_suffix(domain);
            sub.is_some_and(|sub| sub.is_empty() || sub.ends_with('.') && is_labels(sub))
        });
        let text = url.as_str();
        let fits = text.len() <= MAX_URL_CHARS && text.bytes().all(|b| b.is_ascii_graphic());
        (ours && fits).then(|| Self(text.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// `checkout.`, `a.b.`: labels of letters, digits and hyphens, none empty.
fn is_labels(sub: &str) -> bool {
    let label = |label: &str| {
        !label.is_empty()
            && label
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    sub.strip_suffix('.')
        .is_some_and(|labels| labels.split('.').all(label))
}

impl fmt::Debug for CheckoutUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("CheckoutUrl([REDACTED])")
    }
}

/// Why InfinitePay gave no link. The text goes to the log: never anything
/// of the request, nor InfinitePay's answer as it came.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum GatewayError {
    /// It answered no: key, handle or account. Asking again won't help
    /// until that is fixed.
    #[error("refused: {0}")]
    Refused(String),
    /// No usable answer; asking again may work.
    #[error("unavailable: {0}")]
    Unavailable(String),
}

/// What every gateway returns: boxed so the port is object-safe.
pub type GatewayFuture<'a> =
    Pin<Box<dyn Future<Output = Result<CheckoutUrl, GatewayError>> + Send + 'a>>;

/// Makes payment links.
///
/// ```ignore
/// let url = gateway.create_link(&order).await?;
/// ```
pub trait PaymentLinkGateway: Send + Sync + fmt::Debug {
    fn create_link<'a>(&'a self, order: &'a LinkOrder) -> GatewayFuture<'a>;
}

/// The InfinitePay account links are paid into, and the one company it
/// belongs to: signup is open, and another company's links would be paid
/// into this one's account.
#[derive(Debug, Clone)]
pub struct PaymentLinkAccount {
    pub company: TenantId,
    pub gateway: Arc<dyn PaymentLinkGateway>,
}
