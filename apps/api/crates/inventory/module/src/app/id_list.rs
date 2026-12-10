//! Comma-separated id lists in query strings (`variant_ids`, `product_ids`):
//! one request answers a whole screen of rows.

use uuid::Uuid;

use super::error::{Inventory, InventoryError};

/// `raw` = `a,b,c` → ids (1..=`max`, each a UUID, spaces around commas
/// allowed); errors name `field` and the offending part.
///
/// ```ignore
/// let ids = parse_id_list("product_ids", "0190…,0190…", 100)?;
/// ```
pub(crate) fn parse_id_list(field: &str, raw: &str, max: usize) -> Inventory<Vec<Uuid>> {
    let ids: Vec<Uuid> = raw
        .split(',')
        .map(|part| {
            Uuid::parse_str(part.trim()).map_err(|_| {
                InventoryError::Invalid(format!(
                    "{field}: {part:?} is not a UUID; expected comma-separated UUIDs"
                ))
            })
        })
        .collect::<Inventory<_>>()?;
    if ids.len() > max {
        let message = format!("{field}: at most {max} ids, got {}", ids.len());
        return Err(InventoryError::Invalid(message));
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_comma_separated_uuids_up_to_the_limit() {
        let id = Uuid::now_v7();
        assert_eq!(
            parse_id_list("ids", &format!("{id}, {id}"), 2).unwrap(),
            vec![id, id]
        );
        let error = parse_id_list("ids", &format!("{id},x"), 2).unwrap_err();
        assert_eq!(
            error.to_string(),
            "ids: \"x\" is not a UUID; expected comma-separated UUIDs"
        );
        assert!(parse_id_list("ids", "", 2).is_err());
        let error = parse_id_list("ids", &format!("{id},{id},{id}"), 2).unwrap_err();
        assert_eq!(error.to_string(), "ids: at most 2 ids, got 3");
    }
}
