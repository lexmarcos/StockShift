//! Configuration of the catalog's photo adapters: where photo files live
//! (`PHOTO_STORAGE`, `R2_*`) and whether photos can be read by a model
//! (`OPENAI_*`). A blank variable counts as unset, so a copied
//! `.env.example` with empty values starts with the defaults.

use catalog::{OpenAiModel, R2Settings, SecretText};

use crate::config::ConfigError;

/// Reads one variable; `std::env::var(..).ok()` in production, a map in tests.
pub type Lookup<'a> = &'a dyn Fn(&str) -> Option<String>;

pub const DEFAULT_OPENAI_MODEL: &str = "gpt-5.4-mini";
pub const DEFAULT_REASONING_EFFORT: &str = "low";
const REASONING_EFFORTS: [&str; 6] = ["none", "minimal", "low", "medium", "high", "xhigh"];
const R2_VARIABLES: [&str; 4] = [
    "R2_ACCOUNT_ID",
    "R2_BUCKET",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
];

#[derive(Debug, Clone)]
pub enum PhotoStorageChoice {
    /// Files in `MEDIA_DIR`.
    Local,
    R2(R2Settings),
}

/// Present only when `OPENAI_API_KEY` is set.
#[derive(Debug, Clone)]
pub struct PhotoReadingConfig {
    pub api_key: SecretText,
    pub model: OpenAiModel,
}

/// The variable trimmed, `None` when unset or blank.
pub(crate) fn value(lookup: Lookup<'_>, name: &str) -> Option<String> {
    lookup(name)
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

/// `PHOTO_STORAGE`: `local` (default) or `r2`, which needs all four `R2_*`
/// variables; startup fails naming every missing one.
///
/// ```ignore
/// let choice = photo_storage(&|name| std::env::var(name).ok())?;
/// ```
pub fn photo_storage(lookup: Lookup<'_>) -> Result<PhotoStorageChoice, ConfigError> {
    match value(lookup, "PHOTO_STORAGE").as_deref() {
        None | Some("local") => Ok(PhotoStorageChoice::Local),
        Some("r2") => r2_settings(lookup).map(PhotoStorageChoice::R2),
        Some(other) => Err(ConfigError::Invalid {
            name: "PHOTO_STORAGE",
            value: other.to_owned(),
            expected: "local or r2",
        }),
    }
}

fn r2_settings(lookup: Lookup<'_>) -> Result<R2Settings, ConfigError> {
    let missing: Vec<&str> = R2_VARIABLES
        .into_iter()
        .filter(|name| value(lookup, name).is_none())
        .collect();
    if !missing.is_empty() {
        return Err(ConfigError::MissingForR2(missing.join(", ")));
    }
    let get = |name| value(lookup, name).unwrap_or_default();
    Ok(R2Settings {
        endpoint: R2Settings::endpoint_of(&account_id(get("R2_ACCOUNT_ID"))?),
        bucket: bucket_name(get("R2_BUCKET"))?,
        access_key_id: get("R2_ACCESS_KEY_ID"),
        secret_access_key: SecretText::new(get("R2_SECRET_ACCESS_KEY")),
    })
}

/// It becomes a host name, so letters and digits only.
fn account_id(raw: String) -> Result<String, ConfigError> {
    if raw.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Ok(raw);
    }
    Err(ConfigError::Invalid {
        name: "R2_ACCOUNT_ID",
        value: raw,
        expected: "the account id from the Cloudflare dashboard (letters and digits)",
    })
}

/// R2's bucket naming rule: 3–63 lowercase letters, digits and hyphens.
fn bucket_name(raw: String) -> Result<String, ConfigError> {
    let allowed = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
    if (3..=63).contains(&raw.len()) && raw.bytes().all(allowed) {
        return Ok(raw);
    }
    Err(ConfigError::Invalid {
        name: "R2_BUCKET",
        value: raw,
        expected: "3 to 63 lowercase letters, digits or hyphens",
    })
}

/// `OPENAI_API_KEY` unset or blank = no photo reading (the route answers
/// 503). `OPENAI_MODEL` and `OPENAI_REASONING_EFFORT` have defaults.
pub fn photo_reading(lookup: Lookup<'_>) -> Result<Option<PhotoReadingConfig>, ConfigError> {
    let Some(key) = value(lookup, "OPENAI_API_KEY") else {
        return Ok(None);
    };
    let name = value(lookup, "OPENAI_MODEL").unwrap_or_else(|| DEFAULT_OPENAI_MODEL.to_owned());
    let effort = value(lookup, "OPENAI_REASONING_EFFORT")
        .unwrap_or_else(|| DEFAULT_REASONING_EFFORT.to_owned());
    if !REASONING_EFFORTS.contains(&effort.as_str()) {
        return Err(ConfigError::Invalid {
            name: "OPENAI_REASONING_EFFORT",
            value: effort,
            expected: "none, minimal, low, medium, high or xhigh",
        });
    }
    Ok(Some(PhotoReadingConfig {
        api_key: SecretText::new(key),
        model: OpenAiModel {
            name,
            reasoning_effort: effort,
        },
    }))
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name: &str| map.get(name).cloned()
    }

    const R2_FULL: [(&str, &str); 5] = [
        ("PHOTO_STORAGE", "r2"),
        ("R2_ACCOUNT_ID", "0123abcd"),
        ("R2_BUCKET", "stockshift-photos"),
        ("R2_ACCESS_KEY_ID", "key-id"),
        ("R2_SECRET_ACCESS_KEY", "very-secret"),
    ];

    #[test]
    fn storage_is_local_unless_r2_is_asked_for() {
        assert!(matches!(
            photo_storage(&env(&[])).unwrap(),
            PhotoStorageChoice::Local
        ));
        let blank = env(&[("PHOTO_STORAGE", " ")]);
        assert!(matches!(
            photo_storage(&blank).unwrap(),
            PhotoStorageChoice::Local
        ));
        assert!(photo_storage(&env(&[("PHOTO_STORAGE", "s3")])).is_err());
    }

    #[test]
    fn r2_builds_the_account_endpoint_and_hides_the_secret() {
        let PhotoStorageChoice::R2(settings) = photo_storage(&env(&R2_FULL)).unwrap() else {
            panic!("expected r2");
        };
        assert_eq!(
            settings.endpoint,
            "https://0123abcd.r2.cloudflarestorage.com"
        );
        assert_eq!(settings.bucket, "stockshift-photos");
        assert!(!format!("{settings:?}").contains("very-secret"));
    }

    #[test]
    fn r2_names_every_missing_variable() {
        let partial = env(&[
            ("PHOTO_STORAGE", "r2"),
            ("R2_BUCKET", "photos"),
            ("R2_ACCESS_KEY_ID", " "),
        ]);
        let error = photo_storage(&partial).unwrap_err();
        assert_eq!(
            error.to_string(),
            "PHOTO_STORAGE=r2 needs R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY"
        );
    }

    #[test]
    fn r2_account_and_bucket_are_checked() {
        let mut bad_account = R2_FULL;
        bad_account[1] = ("R2_ACCOUNT_ID", "evil.example.com/");
        assert!(photo_storage(&env(&bad_account)).is_err());
        let mut bad_bucket = R2_FULL;
        bad_bucket[2] = ("R2_BUCKET", "Photos");
        assert!(photo_storage(&env(&bad_bucket)).is_err());
    }

    #[test]
    fn reading_is_off_without_a_key_and_defaults_its_model() {
        assert!(
            photo_reading(&env(&[("OPENAI_API_KEY", "")]))
                .unwrap()
                .is_none()
        );
        let config = photo_reading(&env(&[("OPENAI_API_KEY", "sk-test")]))
            .unwrap()
            .unwrap();
        assert_eq!(config.model.name, "gpt-5.4-mini");
        assert_eq!(config.model.reasoning_effort, "low");
        assert!(!format!("{config:?}").contains("sk-test"));
    }

    #[test]
    fn reasoning_effort_must_be_one_the_api_knows() {
        let wrong = env(&[
            ("OPENAI_API_KEY", "sk-test"),
            ("OPENAI_REASONING_EFFORT", "max-ish"),
        ]);
        assert!(photo_reading(&wrong).is_err());
        let high = env(&[
            ("OPENAI_API_KEY", "sk-test"),
            ("OPENAI_REASONING_EFFORT", "high"),
        ]);
        assert_eq!(
            photo_reading(&high)
                .unwrap()
                .unwrap()
                .model
                .reasoning_effort,
            "high"
        );
    }
}
