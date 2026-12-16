//! Configuration of charging by InfinitePay link (`INFINITEPAY_*`). A blank
//! key turns it off. A key set with anything else missing or malformed stops
//! the startup naming the variable, never showing what it holds: the key
//! could have been pasted into the wrong one.

use kernel::TenantId;
use platform::secret::SecretText;
use sales::InfinitePaySettings;
use uuid::Uuid;

use crate::config::ConfigError;
use crate::photo_config::{Lookup, value};

const MAX_KEY_CHARS: usize = 500;
const MAX_HANDLE_CHARS: usize = 60;
const MAX_WEBHOOK_CHARS: usize = 500;

/// Present only when `INFINITEPAY_API_KEY` is set.
#[derive(Debug, Clone)]
pub struct PaymentLinkConfig {
    pub settings: InfinitePaySettings,
    /// `INFINITEPAY_COMPANY_ID`: whose InfinitePay account it is.
    pub company: TenantId,
}

/// ```ignore
/// let links = payment_links(&|name| std::env::var(name).ok())?;
/// ```
pub fn payment_links(lookup: Lookup<'_>) -> Result<Option<PaymentLinkConfig>, ConfigError> {
    let Some(key) = value(lookup, "INFINITEPAY_API_KEY") else {
        return Ok(None);
    };
    let api_key = checked("INFINITEPAY_API_KEY", key, is_key, "the key, in one line")?;
    let (handle, company) = account(lookup)?;
    let webhook_url = value(lookup, "INFINITEPAY_WEBHOOK_URL")
        .map(|url| {
            let expected = "an https:// address, or blank";
            checked("INFINITEPAY_WEBHOOK_URL", url, is_https, expected)
        })
        .transpose()?;
    Ok(Some(PaymentLinkConfig {
        settings: InfinitePaySettings {
            api_key: SecretText::new(api_key),
            handle,
            webhook_url,
        },
        company,
    }))
}

/// The handle and the company, or an error naming each one missing.
fn account(lookup: Lookup<'_>) -> Result<(String, TenantId), ConfigError> {
    let handle = value(lookup, "INFINITEPAY_HANDLE");
    let company = value(lookup, "INFINITEPAY_COMPANY_ID");
    let (handle, company) = match (handle, company) {
        (Some(handle), Some(company)) => (handle, company),
        (handle, company) => {
            let missing = [
                ("INFINITEPAY_HANDLE", handle.is_none()),
                ("INFINITEPAY_COMPANY_ID", company.is_none()),
            ];
            let names = missing
                .iter()
                .filter(|(_, gone)| *gone)
                .map(|(name, _)| *name);
            let names: Vec<&str> = names.collect();
            return Err(ConfigError::MissingForInfinitePay(names.join(", ")));
        }
    };
    let expected = "the account's InfiniteTag without the $ (letters, digits, . _ -)";
    let handle = checked("INFINITEPAY_HANDLE", handle, is_handle, expected)?;
    let company = Uuid::try_parse(&company).map_err(|_| ConfigError::Malformed {
        name: "INFINITEPAY_COMPANY_ID",
        length: company.len(),
        expected: "the company's id, a UUID",
    })?;
    Ok((handle, TenantId::from_uuid(company)))
}

fn checked(
    name: &'static str,
    raw: String,
    ok: fn(&str) -> bool,
    expected: &'static str,
) -> Result<String, ConfigError> {
    if ok(&raw) {
        return Ok(raw);
    }
    Err(ConfigError::Malformed {
        name,
        length: raw.len(),
        expected,
    })
}

/// It becomes a header.
fn is_key(raw: &str) -> bool {
    raw.len() <= MAX_KEY_CHARS && raw.bytes().all(|b| b.is_ascii_graphic())
}

fn is_handle(raw: &str) -> bool {
    raw.len() <= MAX_HANDLE_CHARS
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn is_https(raw: &str) -> bool {
    let rest = raw.strip_prefix("https://").unwrap_or_default();
    raw.len() <= MAX_WEBHOOK_CHARS
        && rest.bytes().all(|b| b.is_ascii_graphic())
        && rest.starts_with(|c: char| c.is_ascii_alphanumeric())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "ip-key-9f2";
    const COMPANY: &str = "0199a1b2-0000-7000-8000-000000000001";

    /// A full configuration with `changes` over it.
    fn parse(
        changes: &'static [(&'static str, &'static str)],
    ) -> Result<Option<PaymentLinkConfig>, ConfigError> {
        payment_links(&|name| {
            let changed = changes.iter().find(|(changed, _)| *changed == name);
            let full = match name {
                "INFINITEPAY_API_KEY" => KEY,
                "INFINITEPAY_HANDLE" => "perfumes.da-ana",
                "INFINITEPAY_COMPANY_ID" => COMPANY,
                _ => "",
            };
            Some(changed.map_or(full, |(_, value)| value).to_owned())
        })
    }

    #[test]
    fn a_blank_key_turns_it_off_whatever_else_is_set() {
        assert!(payment_links(&|_| None).unwrap().is_none());
        let off = parse(&[("INFINITEPAY_API_KEY", " "), ("INFINITEPAY_HANDLE", "$x y")]);
        assert!(off.unwrap().is_none());
    }

    #[test]
    fn a_key_with_its_account_turns_it_on_and_is_never_shown() {
        let config = parse(&[]).unwrap().unwrap();
        assert_eq!(config.company.to_string(), COMPANY);
        assert_eq!(config.settings.handle, "perfumes.da-ana");
        assert_eq!(config.settings.webhook_url, None);
        assert_eq!(config.settings.api_key.expose(), KEY);
        assert!(!format!("{config:?}").contains(KEY));
        let url = "https://api.loja.test/payment-link-notices";
        let config = parse(&[(
            "INFINITEPAY_WEBHOOK_URL",
            "https://api.loja.test/payment-link-notices",
        )]);
        assert_eq!(
            config.unwrap().unwrap().settings.webhook_url.as_deref(),
            Some(url)
        );
    }

    #[test]
    fn a_key_without_its_account_names_what_is_missing() {
        let says = |changes| parse(changes).unwrap_err().to_string();
        assert_eq!(
            says(&[("INFINITEPAY_HANDLE", ""), ("INFINITEPAY_COMPANY_ID", " ")]),
            "INFINITEPAY_API_KEY needs INFINITEPAY_HANDLE, INFINITEPAY_COMPANY_ID"
        );
        assert_eq!(
            says(&[("INFINITEPAY_COMPANY_ID", "")]),
            "INFINITEPAY_API_KEY needs INFINITEPAY_COMPANY_ID"
        );
    }

    /// Each value is the key with something wrong, as if pasted there.
    #[test]
    fn a_malformed_variable_is_named_but_not_shown() {
        for (name, changes) in [
            (
                "INFINITEPAY_API_KEY",
                &[("INFINITEPAY_API_KEY", "ip-key-9f2 x")] as &'static [_],
            ),
            (
                "INFINITEPAY_HANDLE",
                &[("INFINITEPAY_HANDLE", "$ip-key-9f2")],
            ),
            (
                "INFINITEPAY_COMPANY_ID",
                &[("INFINITEPAY_COMPANY_ID", "ip-key-9f2")],
            ),
            (
                "INFINITEPAY_WEBHOOK_URL",
                &[("INFINITEPAY_WEBHOOK_URL", "http://ip-key-9f2")],
            ),
            (
                "INFINITEPAY_WEBHOOK_URL",
                &[("INFINITEPAY_WEBHOOK_URL", "https://")],
            ),
        ] {
            let error = parse(changes).unwrap_err();
            let shown = format!("{error} {error:?}");
            assert!(shown.contains(name), "{shown}");
            assert!(!shown.contains(KEY), "{shown}");
        }
    }
}
