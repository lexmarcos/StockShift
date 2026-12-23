//! Configuration of the catalog's photo adapters: where photo files live
//! (`PHOTO_STORAGE`, `R2_*`) and whether photos can be read by a model, and
//! through which API (`OPENAI_*` or `OPENROUTER_*`). A blank variable counts
//! as unset, so a copied `.env.example` with empty values starts with the
//! defaults.

use catalog::{
    OPENAI_API_BASE, OPENROUTER_API_BASE, OpenAiModel, OpenAiPhotoReader, R2Settings, ReadingError,
    SecretText,
};

use crate::config::ConfigError;

/// Reads one variable; `std::env::var(..).ok()` in production, a map in tests.
pub type Lookup<'a> = &'a dyn Fn(&str) -> Option<String>;

pub const DEFAULT_OPENAI_MODEL: &str = "gpt-5.4-mini";
/// Z.ai's GLM 5.3 Flash: reads images, takes strict JSON schemas on 46 of
/// its 47 OpenRouter endpoints (42 of them keep no data), about $0.0002 a
/// reading (2026-12-23).
pub const DEFAULT_OPENROUTER_MODEL: &str = "z-ai/glm-5.3-flash";
pub const DEFAULT_REASONING_EFFORT: &str = "low";
/// OpenRouter keys start with this; OpenAI's never do (`sk-proj-`,
/// `sk-svcacct-`, or `sk-` and letters and digits).
const OPENROUTER_KEY_PREFIX: &str = "sk-or-";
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

/// Who serves the Responses API the photos are read through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadingService {
    OpenAi,
    /// Many providers behind one API; requests carry routing rules.
    OpenRouter,
}

/// Present only when `OPENAI_API_KEY` or `OPENROUTER_API_KEY` is set.
#[derive(Debug, Clone)]
pub struct PhotoReadingConfig {
    pub service: ReadingService,
    pub api_key: SecretText,
    pub model: OpenAiModel,
}

impl PhotoReadingConfig {
    /// The reader for this service, at its production address.
    ///
    /// ```ignore
    /// let reader = config.reader()?;
    /// ```
    pub fn reader(&self) -> Result<OpenAiPhotoReader, ReadingError> {
        let (key, model) = (self.api_key.clone(), self.model.clone());
        match self.service {
            ReadingService::OpenAi => OpenAiPhotoReader::new(OPENAI_API_BASE, key, model),
            ReadingService::OpenRouter => {
                OpenAiPhotoReader::openrouter(OPENROUTER_API_BASE, key, model)
            }
        }
    }
}

/// The variables of one service and the efforts its API accepts.
struct ServiceVariables {
    service: ReadingService,
    key: &'static str,
    model: &'static str,
    effort: &'static str,
    default_model: &'static str,
    efforts: &'static [&'static str],
    efforts_text: &'static str,
}

const OPENAI_VARIABLES: ServiceVariables = ServiceVariables {
    service: ReadingService::OpenAi,
    key: "OPENAI_API_KEY",
    model: "OPENAI_MODEL",
    effort: "OPENAI_REASONING_EFFORT",
    default_model: DEFAULT_OPENAI_MODEL,
    efforts: &["none", "minimal", "low", "medium", "high", "xhigh"],
    efforts_text: "none, minimal, low, medium, high or xhigh",
};

/// OpenRouter also takes `max`; each model accepts a subset (GLM 5.3
/// Flash: low, high, max; it always reasons, so never `none`).
const OPENROUTER_VARIABLES: ServiceVariables = ServiceVariables {
    service: ReadingService::OpenRouter,
    key: "OPENROUTER_API_KEY",
    model: "OPENROUTER_MODEL",
    effort: "OPENROUTER_REASONING_EFFORT",
    default_model: DEFAULT_OPENROUTER_MODEL,
    efforts: &["none", "minimal", "low", "medium", "high", "xhigh", "max"],
    efforts_text: "none, minimal, low, medium, high, xhigh or max",
};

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

/// Photo reading through OpenAI (`OPENAI_API_KEY`) or OpenRouter
/// (`OPENROUTER_API_KEY`); neither set or blank = no photo reading (the
/// route answers 503). Both set, or a key in the other's variable, fails
/// startup: the key would go to the wrong company. Each service's
/// `*_MODEL` and `*_REASONING_EFFORT` have defaults.
///
/// ```ignore
/// let reading = photo_reading(&|name| std::env::var(name).ok())?;
/// ```
pub fn photo_reading(lookup: Lookup<'_>) -> Result<Option<PhotoReadingConfig>, ConfigError> {
    let openai = value(lookup, OPENAI_VARIABLES.key);
    let openrouter = value(lookup, OPENROUTER_VARIABLES.key);
    let (variables, key) = match (openai, openrouter) {
        (None, None) => return Ok(None),
        (Some(_), Some(_)) => {
            return Err(ConfigError::Conflicting(
                OPENAI_VARIABLES.key,
                OPENROUTER_VARIABLES.key,
            ));
        }
        (Some(key), None) => (&OPENAI_VARIABLES, key),
        (None, Some(key)) => (&OPENROUTER_VARIABLES, key),
    };
    check_key_owner(variables, &key)?;
    Ok(Some(PhotoReadingConfig {
        service: variables.service,
        api_key: SecretText::new(key),
        model: model_settings(lookup, variables)?,
    }))
}

/// An OpenRouter key in `OPENAI_API_KEY` (or the reverse) would be sent to
/// the other company. Only the length is shown: it is a secret.
fn check_key_owner(variables: &ServiceVariables, key: &str) -> Result<(), ConfigError> {
    let is_openrouter_key = key.starts_with(OPENROUTER_KEY_PREFIX);
    let expected = match variables.service {
        ReadingService::OpenAi if is_openrouter_key => {
            "an OpenAI key; an OpenRouter key (sk-or-…) goes in OPENROUTER_API_KEY"
        }
        ReadingService::OpenRouter if !is_openrouter_key => {
            "an OpenRouter key (sk-or-…); an OpenAI key goes in OPENAI_API_KEY"
        }
        _ => return Ok(()),
    };
    Err(ConfigError::Malformed {
        name: variables.key,
        length: key.chars().count(),
        expected,
    })
}

fn model_settings(
    lookup: Lookup<'_>,
    variables: &ServiceVariables,
) -> Result<OpenAiModel, ConfigError> {
    let name = value(lookup, variables.model).unwrap_or_else(|| variables.default_model.into());
    let effort =
        value(lookup, variables.effort).unwrap_or_else(|| DEFAULT_REASONING_EFFORT.to_owned());
    if !variables.efforts.contains(&effort.as_str()) {
        return Err(ConfigError::Invalid {
            name: variables.effort,
            value: effort,
            expected: variables.efforts_text,
        });
    }
    Ok(OpenAiModel {
        name,
        reasoning_effort: effort,
    })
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

    const OPENROUTER_KEY: &str = "sk-or-v1-test";

    #[test]
    fn an_openrouter_key_reads_through_openrouter_with_its_defaults() {
        let config = photo_reading(&env(&[("OPENROUTER_API_KEY", OPENROUTER_KEY)]))
            .unwrap()
            .unwrap();
        assert_eq!(config.service, ReadingService::OpenRouter);
        assert_eq!(config.model.name, "z-ai/glm-5.3-flash");
        assert_eq!(config.model.reasoning_effort, "low");
        assert!(!format!("{config:?}").contains(OPENROUTER_KEY));
        let blank_openai = env(&[
            ("OPENAI_API_KEY", " "),
            ("OPENROUTER_API_KEY", OPENROUTER_KEY),
            ("OPENROUTER_MODEL", "z-ai/glm-5.3-flashx"),
            ("OPENROUTER_REASONING_EFFORT", "max"),
        ]);
        let config = photo_reading(&blank_openai).unwrap().unwrap();
        assert_eq!(config.service, ReadingService::OpenRouter);
        assert_eq!(config.model.name, "z-ai/glm-5.3-flashx");
        assert_eq!(config.model.reasoning_effort, "max");
    }

    #[test]
    fn each_service_reads_only_its_own_model_variables() {
        let crossed = env(&[
            ("OPENAI_API_KEY", "sk-test"),
            ("OPENROUTER_MODEL", "z-ai/glm-5.3-flash"),
            ("OPENROUTER_REASONING_EFFORT", "max"),
        ]);
        let config = photo_reading(&crossed).unwrap().unwrap();
        assert_eq!(config.service, ReadingService::OpenAi);
        assert_eq!(config.model.name, "gpt-5.4-mini");
        let openai_max = env(&[
            ("OPENAI_API_KEY", "sk-test"),
            ("OPENAI_REASONING_EFFORT", "max"),
        ]);
        let error = photo_reading(&openai_max).unwrap_err().to_string();
        assert!(error.contains("OPENAI_REASONING_EFFORT"), "{error}");
        let wrong = env(&[
            ("OPENROUTER_API_KEY", OPENROUTER_KEY),
            ("OPENROUTER_REASONING_EFFORT", "max-ish"),
        ]);
        let error = photo_reading(&wrong).unwrap_err().to_string();
        assert!(error.contains("OPENROUTER_REASONING_EFFORT"), "{error}");
    }

    #[test]
    fn both_keys_fail_naming_both() {
        let both = env(&[
            ("OPENAI_API_KEY", "sk-test"),
            ("OPENROUTER_API_KEY", OPENROUTER_KEY),
        ]);
        let error = photo_reading(&both).unwrap_err().to_string();
        assert_eq!(error, "set OPENAI_API_KEY or OPENROUTER_API_KEY, not both");
    }

    /// The key would be sent to the other company; the error never shows it.
    #[test]
    fn a_key_in_the_other_services_variable_fails_without_showing_it() {
        let in_openai = env(&[("OPENAI_API_KEY", OPENROUTER_KEY)]);
        let error = photo_reading(&in_openai).unwrap_err().to_string();
        assert!(
            error.contains("OPENAI_API_KEY") && error.contains("OPENROUTER_API_KEY"),
            "{error}"
        );
        assert!(!error.contains(OPENROUTER_KEY), "{error}");
        let in_openrouter = env(&[("OPENROUTER_API_KEY", "sk-proj-secret")]);
        let error = photo_reading(&in_openrouter).unwrap_err().to_string();
        assert!(error.contains("OPENROUTER_API_KEY"), "{error}");
        assert!(!error.contains("sk-proj-secret"), "{error}");
    }

    #[test]
    fn each_service_gets_its_own_reader() {
        let reader = |pairs: &[(&str, &str)]| {
            let config = photo_reading(&env(pairs)).unwrap().unwrap();
            format!("{:?}", config.reader().unwrap())
        };
        let openai = reader(&[("OPENAI_API_KEY", "sk-test")]);
        assert!(
            openai.contains("https://api.openai.com/v1/responses")
                && openai.contains("routing: None"),
            "{openai}"
        );
        let openrouter = reader(&[("OPENROUTER_API_KEY", OPENROUTER_KEY)]);
        assert!(
            openrouter.contains("https://openrouter.ai/api/v1/responses")
                && openrouter.contains("require_parameters: true"),
            "{openrouter}"
        );
    }
}
