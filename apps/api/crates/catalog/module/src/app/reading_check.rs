//! What a photo reading may suggest: every field the model gave goes
//! through the catalog's own rules, and whatever fails is dropped (empty is
//! better than wrong; she types it). Pure, so tests feed it any answer.

use std::collections::BTreeSet;

use catalog_domain::{
    CatalogName, Description, Gtin, MAX_DESCRIPTION_CHARS, MAX_TAGS_PER_PRODUCT, NetContentUnit,
    ProductName, VariantNetContent,
};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::app::views::NetContentView;
use crate::infra::photo_readings::CompanyNames;
use crate::reading::{ModelReading, ReadField};

/// Suggestions for the new-product form. Every field may be empty; ids are
/// the company's own.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, ToSchema)]
pub struct PhotoReading {
    /// The commercial name ("Essencial Duo"), without brand, size or type.
    pub name: Option<String>,
    /// The net content printed on the package, for "Peso ou volume".
    pub net_content: Option<NetContentView>,
    pub brand_id: Option<Uuid>,
    /// The brand printed on the package when the company has no such brand.
    pub brand_on_label: Option<String>,
    pub category_id: Option<Uuid>,
    pub tag_ids: Vec<Uuid>,
    pub description: Option<String>,
    /// A GTIN with a valid check digit, as printed.
    pub barcode: Option<String>,
    /// Filled fields the model was not sure about.
    pub uncertain: Vec<ReadingField>,
}

/// A field of a photo reading that `uncertain` can name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReadingField {
    Name,
    NetContent,
    BrandId,
    CategoryId,
    TagIds,
    Description,
    Barcode,
}

/// The reading the client sees: `reading` checked against the catalog's
/// rules and `names`. A photo that isn't a product gives an empty answer.
///
/// ```ignore
/// let suggestion = check_reading(reading, &names);
/// ```
pub(crate) fn check_reading(reading: ModelReading, names: &CompanyNames) -> PhotoReading {
    if !reading.is_product {
        return PhotoReading::default();
    }
    let (brand_id, brand_on_label) = brand_of(&reading, &names.brands);
    let mut checked = PhotoReading {
        name: reading.name.as_deref().and_then(product_name),
        net_content: net_content(&reading),
        brand_id,
        brand_on_label,
        category_id: reading
            .category
            .as_deref()
            .and_then(|c| exact(c, &names.categories)),
        tag_ids: tag_ids(&reading.tags, &names.tags),
        description: reading.description.as_deref().and_then(description),
        barcode: reading.barcode.as_deref().and_then(barcode),
        uncertain: Vec::new(),
    };
    checked.uncertain = uncertain_fields(&reading.uncertain, &checked);
    checked
}

/// Words of someone talking about the photo, not of a product's package.
const REMARK_WORDS: [&str; 9] = [
    "legível",
    "legíveis",
    "ilegível",
    "ilegíveis",
    "foto",
    "imagem",
    "null",
    "none",
    "n/a",
];

/// Whether the model talked to itself in a field ("100 ml? Não — nada além
/// do nome está legível.") instead of answering it or leaving it null. A
/// question mark or one of [`REMARK_WORDS`] is enough: the field stays empty.
fn is_a_remark(raw: &str) -> bool {
    let text = raw.to_lowercase();
    text.contains('?')
        || text
            .split(|c: char| !c.is_alphanumeric() && c != '/')
            .any(|word| REMARK_WORDS.contains(&word))
}

fn product_name(raw: &str) -> Option<String> {
    if is_a_remark(raw) {
        return None;
    }
    ProductName::parse(raw).ok().map(|n| n.as_str().to_owned())
}

/// The numbers in `text`, as printed: "100 mL / 3.4 FL OZ" → 100, 3, 4.
fn numbers(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_ascii_digit())
        .filter(|n| !n.is_empty())
}

/// Whether the size the model copied is in what it transcribed. Without
/// this, a package with no size got "100 ml" from nowhere (2026-12-25).
fn size_was_seen(reading: &ModelReading) -> bool {
    let Some(copied) = reading.net_content_text.as_deref() else {
        return false;
    };
    let seen: BTreeSet<&str> = reading
        .visible_text
        .iter()
        .flat_map(|t| numbers(t))
        .collect();
    let mut copied = numbers(copied).peekable();
    copied.peek().is_some() && copied.all(|n| seen.contains(n))
}

/// Amount and unit together or nothing, by the variant's own rules, and
/// only when the package's own text says so.
fn net_content(reading: &ModelReading) -> Option<NetContentView> {
    if !size_was_seen(reading) {
        return None;
    }
    let unit = NetContentUnit::parse(reading.net_content_unit.as_deref()?).ok()?;
    VariantNetContent::from_decimal(reading.net_content_amount?, unit).map(NetContentView::from)
}

/// The id of the one entry named exactly `name`.
fn exact(name: &str, entries: &[(Uuid, String)]) -> Option<Uuid> {
    entries.iter().find(|(_, n)| n == name).map(|(id, _)| *id)
}

/// The company's brand when the model picked one, or one whose name the
/// label spells in another case; otherwise what the label says, so she
/// sees which brand to add.
fn brand_of(reading: &ModelReading, brands: &[(Uuid, String)]) -> (Option<Uuid>, Option<String>) {
    if let Some(id) = reading.brand.as_deref().and_then(|b| exact(b, brands)) {
        return (Some(id), None);
    }
    let printed = reading
        .brand_on_label
        .as_deref()
        .or(reading.brand.as_deref());
    let printed = printed.filter(|p| !is_a_remark(p));
    let Some(printed) = printed.and_then(|p| CatalogName::parse("brand", p).ok()) else {
        return (None, None);
    };
    let same = brands
        .iter()
        .find(|(_, n)| n.to_lowercase() == printed.fold_key());
    match same {
        Some((id, _)) => (Some(*id), None),
        None => (None, Some(printed.as_str().to_owned())),
    }
}

fn tag_ids(read: &[String], tags: &[(Uuid, String)]) -> Vec<Uuid> {
    let mut seen = BTreeSet::new();
    read.iter()
        .filter_map(|name| exact(name, tags))
        .filter(|id| seen.insert(*id))
        .take(MAX_TAGS_PER_PRODUCT)
        .collect()
}

/// Cut to the limit, then the description rules (a cut can leave a space).
fn description(raw: &str) -> Option<String> {
    if is_a_remark(raw) {
        return None;
    }
    let cut: String = raw.chars().take(MAX_DESCRIPTION_CHARS).collect();
    let parsed = Description::parse_optional(Some(&cut)).ok()??;
    Some(parsed.as_str().to_owned())
}

/// Digits as printed, spaces between groups removed; only a valid GTIN.
fn barcode(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    Gtin::parse(&digits)
        .ok()
        .map(|code| code.as_str().to_owned())
}

/// The model's doubts, named as the answer's fields, only for fields that
/// survived the checks (no hint on an empty field).
fn uncertain_fields(doubts: &[ReadField], checked: &PhotoReading) -> Vec<ReadingField> {
    let fields: BTreeSet<ReadingField> = doubts
        .iter()
        .filter_map(|doubt| answer_field(*doubt, checked))
        .collect();
    fields.into_iter().collect()
}

fn answer_field(doubt: ReadField, checked: &PhotoReading) -> Option<ReadingField> {
    let (field, filled) = match doubt {
        ReadField::Name => (ReadingField::Name, checked.name.is_some()),
        ReadField::NetContent => (ReadingField::NetContent, checked.net_content.is_some()),
        ReadField::Brand => (ReadingField::BrandId, checked.brand_id.is_some()),
        ReadField::Category => (ReadingField::CategoryId, checked.category_id.is_some()),
        ReadField::Tags => (ReadingField::TagIds, !checked.tag_ids.is_empty()),
        ReadField::Description => (ReadingField::Description, checked.description.is_some()),
        ReadField::Barcode => (ReadingField::Barcode, checked.barcode.is_some()),
        // Not form fields: they only steer the category.
        ReadField::ProductType | ReadField::Audience => return None,
    };
    filled.then_some(field)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn barcodes_lose_their_spaces_and_must_pass_the_check_digit() {
        assert_eq!(
            barcode(" 400 6381 333931\n").as_deref(),
            Some("4006381333931")
        );
        assert_eq!(barcode("4006381333932"), None);
        assert_eq!(barcode("40063813339X1"), None);
    }

    #[test]
    fn descriptions_are_cut_to_the_limit_and_blank_is_none() {
        let long = format!("{} fim", "é".repeat(MAX_DESCRIPTION_CHARS));
        assert_eq!(
            description(&long).unwrap().chars().count(),
            MAX_DESCRIPTION_CHARS
        );
        assert_eq!(description("   "), None);
    }

    /// The first is what a photo of a jar left in her form on 2026-12-25.
    #[test]
    fn remarks_about_the_photo_never_become_a_description_or_a_name() {
        for remark in [
            "100 ml? Não — nada além do nome está legível.",
            "Texto ilegível.",
            "Não informado na foto",
            "null",
            "N/A",
        ] {
            assert_eq!(description(remark), None, "{remark}");
            assert_eq!(product_name(remark), None, "{remark}");
        }
        for fact in [
            "Hidratante corporal com fotoproteção FPS 30.",
            "Creme que reduz linhas visíveis.",
        ] {
            assert_eq!(description(fact).as_deref(), Some(fact));
        }
    }

    #[test]
    fn a_net_content_needs_both_halves_and_an_exact_tenth() {
        let read = |amount, unit: Option<&str>| {
            net_content(&ModelReading {
                visible_text: vec!["CONTEÚDO 1".into()],
                net_content_text: Some("CONTEÚDO 1".into()),
                net_content_amount: amount,
                net_content_unit: unit.map(str::to_owned),
                ..ModelReading::default()
            })
            .map(|n| n.amount_tenths)
        };
        assert_eq!(read(Some(3.5), Some("g")), Some(35));
        assert_eq!(read(Some(1000.0), Some("ml")), Some(10_000));
        assert_eq!(read(Some(100.0), None), None);
        assert_eq!(read(None, Some("ml")), None);
        assert_eq!(read(Some(3.0), Some("un")), None);
        assert_eq!(read(Some(0.25), Some("g")), None);
        assert_eq!(read(Some(0.0), Some("g")), None);
    }

    #[test]
    fn a_size_that_is_not_in_the_transcribed_text_is_dropped() {
        let read = |visible: &[&str], copied: Option<&str>| {
            net_content(&ModelReading {
                visible_text: visible.iter().map(|&t| t.to_owned()).collect(),
                net_content_text: copied.map(str::to_owned),
                net_content_amount: Some(100.0),
                net_content_unit: Some("ml".into()),
                ..ModelReading::default()
            })
            .is_some()
        };
        assert!(read(&["LILY", "100 mL / 3.4 FL OZ"], Some("100 ml")));
        assert!(read(&["conteúdo", "100", "ml"], Some("CONTEÚDO 100 ml")));
        assert!(!read(&["O BOTICÁRIO", "LILY"], Some("100 ml")));
        assert!(!read(&["1000 ml"], Some("100 ml")));
        assert!(!read(&["100 ml"], None));
        assert!(!read(&["100 ml"], Some("ml")));
    }

    #[test]
    fn tags_are_matched_exactly_once_each_and_capped() {
        let tags: Vec<(Uuid, String)> =
            (0..25).map(|i| (Uuid::now_v7(), format!("t{i}"))).collect();
        let mut read: Vec<String> = tags.iter().map(|(_, n)| n.clone()).collect();
        read.push("t0".into());
        read.push("T1".into());
        let ids = tag_ids(&read, &tags);
        assert_eq!(ids.len(), MAX_TAGS_PER_PRODUCT);
        assert_eq!(ids.first(), tags.first().map(|(id, _)| id));
    }

    #[test]
    fn doubts_about_dropped_or_non_form_fields_are_ignored() {
        let checked = PhotoReading {
            name: Some("Lily".into()),
            ..PhotoReading::default()
        };
        let doubts = [
            ReadField::Barcode,
            ReadField::Audience,
            ReadField::Name,
            ReadField::Name,
        ];
        assert_eq!(uncertain_fields(&doubts, &checked), [ReadingField::Name]);
    }
}
