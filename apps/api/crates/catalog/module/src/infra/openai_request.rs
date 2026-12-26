//! The OpenAI Responses API request for a photo reading: instructions
//! (`photo_reading_prompt.md`, verbatim), the company's lists as text, the
//! image as a base64 data URL at `detail: "high"`, and a strict JSON schema
//! built per request so `brand`, `category` and `tags` can only be names
//! the company has. OpenRouter serves the same API in front of many
//! providers, so its requests also carry [`ProviderRouting`].
//!
//! Pure: no I/O, so tests check the exact body from fixed input.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use serde::ser::SerializeMap;
use serde_json::{Value, json};

use crate::reading::{PhotoReadingRequest, ReadField};

/// The model's instructions. Kept as a file so it reads (and diffs) as prose.
pub(crate) const PHOTO_READING_PROMPT: &str = include_str!("photo_reading_prompt.md");

/// Structured Outputs allows 1000 enum values per schema, and a single
/// enum over 250 values has a 15,000-character cap (developers.openai.com,
/// structured-outputs, "Supported schemas"). Lists past these limits are
/// sent as plain strings instead (the server maps names back anyway), so a
/// company with many tags still gets readings instead of 400s.
const MAX_ENUM_PER_LIST: usize = 250;
const ENUM_BUDGET: usize = 900;
/// Reasoning tokens count against it; `visible_text` can be long.
const MAX_OUTPUT_TOKENS: u32 = 6000;
const SCHEMA_NAME: &str = "product_photo_reading";
const NET_CONTENT_UNITS: [&str; 2] = ["ml", "g"];
const AUDIENCES: [&str; 4] = ["masculino", "feminino", "infantil", "unissex"];

/// Model and reasoning effort, from the server's configuration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenAiModel {
    /// e.g. `gpt-5.4-mini`, or `z-ai/glm-5.3-flash` on OpenRouter.
    pub name: String,
    /// `none`, `minimal`, `low`, `medium`, `high` or `xhigh` (OpenRouter
    /// also takes `max`; each model accepts its own subset).
    pub reasoning_effort: String,
}

/// OpenRouter's `provider` preferences (openrouter.ai/docs, "Provider
/// Routing"). Without `require_parameters` a provider that can't do
/// structured outputs may get the request and ignore the schema; `zdr` and
/// `data_collection: "deny"` keep her product photos off providers that
/// store prompts or train on them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct ProviderRouting {
    require_parameters: bool,
    zdr: bool,
    data_collection: &'static str,
}

impl ProviderRouting {
    /// The only routing photo readings use.
    pub(crate) const STRICT_AND_PRIVATE: Self = Self {
        require_parameters: true,
        zdr: true,
        data_collection: "deny",
    };
}

/// The request body, serialized exactly as sent. Bytes, not a `Value`:
/// a `serde_json::Map` would sort the schema's properties. `routing` is
/// `Some` for OpenRouter only: OpenAI doesn't know the field.
///
/// ```ignore
/// let body: Vec<u8> = build_request(&model, None, &request);
/// ```
pub(crate) fn build_request(
    model: &OpenAiModel,
    routing: Option<ProviderRouting>,
    request: &PhotoReadingRequest,
) -> Vec<u8> {
    let body = RequestBody {
        model: &model.name,
        instructions: PHOTO_READING_PROMPT,
        input: [json!({
            "role": "user",
            "content": [
                { "type": "input_text", "text": lists_text(request) },
                { "type": "input_image", "image_url": data_url(request), "detail": "high" },
            ],
        })],
        reasoning: json!({ "effort": model.reasoning_effort }),
        text: TextOptions {
            format: SchemaFormat {
                kind: "json_schema",
                name: SCHEMA_NAME,
                strict: true,
                schema: reading_schema(request),
            },
        },
        max_output_tokens: MAX_OUTPUT_TOKENS,
        // Nothing of hers is kept on OpenAI's side for later retrieval.
        // OpenRouter keeps nothing either way, and accepts `false`.
        store: false,
        provider: routing,
    };
    serde_json::to_vec(&body).unwrap_or_default()
}

#[derive(Serialize)]
struct RequestBody<'a> {
    model: &'a str,
    instructions: &'static str,
    input: [Value; 1],
    reasoning: Value,
    text: TextOptions,
    max_output_tokens: u32,
    store: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    provider: Option<ProviderRouting>,
}

#[derive(Serialize)]
struct TextOptions {
    format: SchemaFormat,
}

#[derive(Serialize)]
struct SchemaFormat {
    #[serde(rename = "type")]
    kind: &'static str,
    name: &'static str,
    strict: bool,
    schema: ObjectSchema,
}

fn data_url(request: &PhotoReadingRequest) -> String {
    format!(
        "data:{};base64,{}",
        request.content_type,
        STANDARD.encode(&request.image)
    )
}

/// The lists next to the image, as JSON arrays: unambiguous even when a
/// name has commas or quotes.
fn lists_text(request: &PhotoReadingRequest) -> String {
    let list = |names: &[String]| serde_json::to_string(names).unwrap_or_else(|_| "[]".into());
    format!(
        "The reseller's lists (JSON).\nbrands: {}\ncategories: {}\ntags: {}",
        list(&request.brands),
        list(&request.categories),
        list(&request.tags),
    )
}

/// Properties serialized in the order given. Structured Outputs answers in
/// schema order, and `visible_text` (the evidence) must come first; a
/// `serde_json::Map` would sort the keys.
struct OrderedProperties(Vec<(&'static str, Value)>);

impl Serialize for OrderedProperties {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (name, schema) in &self.0 {
            map.serialize_entry(name, schema)?;
        }
        map.end()
    }
}

#[derive(Serialize)]
struct ObjectSchema {
    #[serde(rename = "type")]
    kind: &'static str,
    properties: OrderedProperties,
    required: Vec<&'static str>,
    #[serde(rename = "additionalProperties")]
    additional_properties: bool,
}

fn reading_schema(request: &PhotoReadingRequest) -> ObjectSchema {
    let mut budget = EnumBudget(ENUM_BUDGET);
    let properties = vec![
        (
            "visible_text",
            json!({ "type": "array", "items": { "type": "string" } }),
        ),
        // Somewhere to put remarks, which otherwise end up in a form field.
        ("notes", nullable_string()),
        ("name", nullable_string()),
        // Copied first, then amount and unit apart: as one nullable object
        // the model answered null for sizes it had just read (2026-12-25).
        ("net_content_text", nullable_string()),
        ("net_content_amount", json!({ "type": ["number", "null"] })),
        (
            "net_content_unit",
            nullable_choice(Some(&NET_CONTENT_UNITS.map(String::from))),
        ),
        ("brand", nullable_choice(budget.take(&request.brands))),
        ("brand_on_label", nullable_string()),
        ("product_type", nullable_string()),
        (
            "audience",
            nullable_choice(Some(&AUDIENCES.map(String::from))),
        ),
        (
            "category",
            nullable_choice(budget.take(&request.categories)),
        ),
        (
            "tags",
            json!({ "type": "array", "items": choice(budget.take(&request.tags)) }),
        ),
        ("description", nullable_string()),
        ("barcode", nullable_string()),
        (
            "uncertain",
            json!({ "type": "array", "items": {
                "type": "string",
                "enum": ReadField::ALL.map(ReadField::schema_name),
            }}),
        ),
        ("is_product", json!({ "type": "boolean" })),
    ];
    ObjectSchema {
        kind: "object",
        required: properties.iter().map(|(name, _)| *name).collect(),
        properties: OrderedProperties(properties),
        additional_properties: false,
    }
}

/// Enum values left for the company's lists.
struct EnumBudget(usize);

impl EnumBudget {
    /// The list, when it can be an enum: not empty, not too long, within
    /// what is left of the budget (one extra value for `null`).
    fn take<'a>(&mut self, names: &'a [String]) -> Option<&'a [String]> {
        let cost = names.len() + 1;
        if names.is_empty() || names.len() > MAX_ENUM_PER_LIST || cost > self.0 {
            return None;
        }
        self.0 -= cost;
        Some(names)
    }
}

fn nullable_string() -> Value {
    json!({ "type": ["string", "null"] })
}

/// One of `names` or null; any string or null without a list.
fn nullable_choice(names: Option<&[String]>) -> Value {
    let Some(names) = names else {
        return nullable_string();
    };
    let mut values: Vec<Value> = names.iter().map(|n| Value::String(n.clone())).collect();
    values.push(Value::Null);
    json!({ "type": ["string", "null"], "enum": values })
}

fn choice(names: Option<&[String]>) -> Value {
    match names {
        Some(names) => json!({ "type": "string", "enum": names }),
        None => json!({ "type": "string" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_budget_drops_lists_that_do_not_fit() {
        let mut budget = EnumBudget(10);
        let five: Vec<String> = (0..5).map(|i| i.to_string()).collect();
        assert!(budget.take(&five).is_some());
        assert!(budget.take(&[]).is_none());
        assert!(budget.take(&five).is_none(), "6 more do not fit in 4");
        let many: Vec<String> = (0..=MAX_ENUM_PER_LIST).map(|i| i.to_string()).collect();
        assert!(EnumBudget(ENUM_BUDGET).take(&many).is_none());
    }
}
