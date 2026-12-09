//! Product tags ("características": Amadeirado, Doce…), written by name.

use std::collections::BTreeSet;

use crate::{CatalogName, CatalogRuleError};

/// Per product; a filter label, not a description.
pub const MAX_TAGS_PER_PRODUCT: usize = 20;

/// Request tag names → valid names, trimmed and deduplicated ignoring case
/// (the first spelling wins), in request order.
///
/// ```
/// let tags = catalog_domain::parse_tag_names(&[" Doce".into(), "doce".into(), "Amadeirado".into()]).unwrap();
/// let names: Vec<&str> = tags.iter().map(|t| t.as_str()).collect();
/// assert_eq!(names, ["Doce", "Amadeirado"]);
/// ```
pub fn parse_tag_names(raw: &[String]) -> Result<Vec<CatalogName>, CatalogRuleError> {
    let mut seen = BTreeSet::new();
    let mut names = Vec::new();
    for value in raw {
        let name = CatalogName::parse("tags", value)?;
        if seen.insert(name.fold_key()) {
            names.push(name);
        }
    }
    if names.len() > MAX_TAGS_PER_PRODUCT {
        return Err(CatalogRuleError::Tags(format!(
            "expected at most {MAX_TAGS_PER_PRODUCT} distinct tags, got {}",
            names.len()
        )));
    }
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_tags_are_rejected_naming_the_field() {
        let error = parse_tag_names(&["  ".into()]).unwrap_err();
        assert_eq!(
            error.to_string(),
            "tags \"  \" is invalid: must not be blank"
        );
    }

    #[test]
    fn more_than_twenty_distinct_tags_are_rejected() {
        let many: Vec<String> = (0..21).map(|i| format!("tag {i}")).collect();
        assert!(parse_tag_names(many.get(..20).unwrap()).is_ok());
        assert!(parse_tag_names(&many).is_err());
    }
}
