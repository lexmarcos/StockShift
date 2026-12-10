//! Free-text fields. All are trimmed and single-line (except descriptions),
//! with a maximum length in characters. The table CHECKs (migration 0010)
//! require `value = btrim(value)`, a length range and no ASCII control
//! characters; Rust trims all Unicode whitespace and rejects every control
//! character, so it is at least as strict.

use crate::CatalogRuleError;

pub const MAX_PRODUCT_NAME_CHARS: usize = 120;
/// Brands, categories, tags.
pub const MAX_NAME_CHARS: usize = 60;
pub const MAX_LABEL_CHARS: usize = 60;
pub const MAX_DESCRIPTION_CHARS: usize = 2000;
const MAX_SEARCH_CHARS: usize = 120;
/// Notes on other modules' documents (stock entries, write-offs).
pub const MAX_NOTE_CHARS: usize = 500;

/// Trimmed, non-empty, at most `max` characters, no control characters
/// (line breaks too unless `multiline`).
fn clean(
    field: &'static str,
    raw: &str,
    max: usize,
    multiline: bool,
) -> Result<String, CatalogRuleError> {
    let invalid = |reason| CatalogRuleError::InvalidText {
        field,
        value: raw.to_owned(),
        reason,
    };
    let value = raw.trim();
    if value.is_empty() {
        return Err(invalid("must not be blank"));
    }
    if value.chars().count() > max {
        return Err(invalid(too_long(max)));
    }
    if let Some(reason) = control_characters(value, multiline) {
        return Err(invalid(reason));
    }
    Ok(value.to_owned())
}

/// Why `value` is refused for its control characters, if it is. Multiline
/// text may hold line breaks and tabs.
fn control_characters(value: &str, multiline: bool) -> Option<&'static str> {
    let allowed = |c: char| multiline && (c == '\n' || c == '\r' || c == '\t');
    if !value.chars().any(|c| c.is_control() && !allowed(c)) {
        return None;
    }
    Some(if multiline {
        "must not contain control characters"
    } else {
        "must be a single line without control characters"
    })
}

fn too_long(max: usize) -> &'static str {
    match max {
        MAX_PRODUCT_NAME_CHARS => "longer than 120 characters",
        MAX_NAME_CHARS => "longer than 60 characters",
        MAX_DESCRIPTION_CHARS => "longer than 2000 characters",
        MAX_NOTE_CHARS => "longer than 500 characters",
        _ => "too long",
    }
}

/// Product name: 1–120 characters, single line.
///
/// ```
/// let name = catalog_domain::ProductName::parse("  Kaiak Aventura ").unwrap();
/// assert_eq!(name.as_str(), "Kaiak Aventura");
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProductName(String);

impl ProductName {
    pub fn parse(raw: &str) -> Result<Self, CatalogRuleError> {
        clean("name", raw, MAX_PRODUCT_NAME_CHARS, false).map(Self)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Name of a brand, category or tag: 1–60 characters, single line.
///
/// ```
/// let brand = catalog_domain::CatalogName::parse("name", "Natura").unwrap();
/// assert_eq!(brand.as_str(), "Natura");
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogName(String);

impl CatalogName {
    /// `field` names the input in the error ("name", "tags[2]").
    pub fn parse(field: &'static str, raw: &str) -> Result<Self, CatalogRuleError> {
        clean(field, raw, MAX_NAME_CHARS, false).map(Self)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Comparison key for "unique, case-insensitive" (mirrors `lower()`).
    pub fn fold_key(&self) -> String {
        self.0.to_lowercase()
    }
}

/// Variant label ("100 ml", "M", "Vermelho"): 1–60 characters, single line.
/// A blank label means "no label" — see [`VariantLabel::parse_optional`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VariantLabel(String);

impl VariantLabel {
    /// `None` and blank input both mean no label.
    ///
    /// ```
    /// use catalog_domain::VariantLabel;
    /// assert_eq!(VariantLabel::parse_optional(Some("  ")).unwrap(), None);
    /// assert_eq!(VariantLabel::parse_optional(Some(" 50 ml ")).unwrap().unwrap().as_str(), "50 ml");
    /// ```
    pub fn parse_optional(raw: Option<&str>) -> Result<Option<Self>, CatalogRuleError> {
        match raw {
            Some(raw) if !raw.trim().is_empty() => {
                clean("label", raw, MAX_LABEL_CHARS, false).map(|v| Some(Self(v)))
            }
            _ => Ok(None),
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// A label [`crate::NetContent`] formatted: short, single line, never
    /// blank by construction (a property test runs it through `parse_optional`).
    pub(crate) fn from_net_content(label: String) -> Self {
        Self(label)
    }

    /// Comparison key for "distinct, case-insensitive" (mirrors `lower()`).
    pub fn fold_key(&self) -> String {
        self.0.to_lowercase()
    }
}

/// Product description: up to 2000 characters, line breaks allowed. Blank
/// means no description.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Description(String);

impl Description {
    /// ```
    /// use catalog_domain::Description;
    /// assert_eq!(Description::parse_optional(Some("")).unwrap(), None);
    /// ```
    pub fn parse_optional(raw: Option<&str>) -> Result<Option<Self>, CatalogRuleError> {
        match raw {
            Some(raw) if !raw.trim().is_empty() => {
                clean("description", raw, MAX_DESCRIPTION_CHARS, true).map(|v| Some(Self(v)))
            }
            _ => Ok(None),
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// A text field of another module that follows the same rules and the
/// same SQL check (`catalog_text_ok(value, max, multiline)`), so there is
/// one Rust mirror of that function: store names, lot codes, notes.
///
/// ```
/// use catalog_domain::FreeText;
/// let note = FreeText::parse_optional("note", Some(" caixa amassada\n"), 500, true).unwrap();
/// assert_eq!(note.unwrap().as_str(), "caixa amassada");
/// assert!(FreeText::parse("lot_code", "a\nb", 60, false).is_err());
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FreeText(String);

impl FreeText {
    pub fn parse(
        field: &'static str,
        raw: &str,
        max: usize,
        multiline: bool,
    ) -> Result<Self, CatalogRuleError> {
        clean(field, raw, max, multiline).map(Self)
    }

    /// `None` and blank input both mean "not given".
    pub fn parse_optional(
        field: &'static str,
        raw: Option<&str>,
        max: usize,
        multiline: bool,
    ) -> Result<Option<Self>, CatalogRuleError> {
        match raw {
            Some(raw) if !raw.trim().is_empty() => {
                Self::parse(field, raw, max, multiline).map(Some)
            }
            _ => Ok(None),
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Text typed in the product search box. Blank = no search.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchText(String);

impl SearchText {
    /// ```
    /// let search = catalog_domain::SearchText::parse_optional(Some(" kaiak ")).unwrap();
    /// assert_eq!(search.unwrap().as_str(), "kaiak");
    /// ```
    pub fn parse_optional(raw: Option<&str>) -> Result<Option<Self>, CatalogRuleError> {
        match raw {
            Some(raw) if !raw.trim().is_empty() => {
                clean("search", raw, MAX_SEARCH_CHARS, false).map(|v| Some(Self(v)))
            }
            _ => Ok(None),
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_bounded() {
        assert_eq!(ProductName::parse(" a ").unwrap().as_str(), "a");
        assert!(ProductName::parse(&"x".repeat(120)).is_ok());
        assert!(ProductName::parse(&"x".repeat(121)).is_err());
        assert!(CatalogName::parse("name", &"é".repeat(61)).is_err());
        assert!(ProductName::parse(" \t ").is_err());
    }

    #[test]
    fn single_line_fields_reject_line_breaks() {
        let error = ProductName::parse("a\nb").unwrap_err();
        assert_eq!(
            error.to_string(),
            "name \"a\\nb\" is invalid: must be a single line without control characters"
        );
        assert!(Description::parse_optional(Some("a\nb")).unwrap().is_some());
        assert!(Description::parse_optional(Some("a\u{7}b")).is_err());
    }

    #[test]
    fn labels_fold_case_for_uniqueness() {
        let label = VariantLabel::parse_optional(Some("Vermelho ML")).unwrap();
        assert_eq!(label.unwrap().fold_key(), "vermelho ml");
    }
}
