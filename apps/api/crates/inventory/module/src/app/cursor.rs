//! Opaque keyset cursors: base64url of a small JSON value. Clients pass
//! back `next_cursor` as-is; anything else is a 422.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::error::{Inventory, InventoryError};

pub(crate) const PAGE_SIZE: usize = 30;

pub(crate) fn encode<T: Serialize>(key: &T) -> String {
    URL_SAFE_NO_PAD.encode(serde_json::to_vec(key).unwrap_or_default())
}

pub(crate) fn decode<T: DeserializeOwned>(raw: Option<&str>) -> Inventory<Option<T>> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    let invalid = || {
        InventoryError::Invalid(
            "cursor is invalid: pass next_cursor from the previous page".to_owned(),
        )
    };
    let bytes = URL_SAFE_NO_PAD.decode(raw).map_err(|_| invalid())?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| invalid())
}

/// Keeps the first `PAGE_SIZE` of `rows` (fetched with one extra row) and
/// the cursor of the last kept one when more exist.
pub(crate) fn page<T, K: Serialize>(
    mut rows: Vec<T>,
    key: impl Fn(&T) -> K,
) -> (Vec<T>, Option<String>) {
    let has_more = rows.len() > PAGE_SIZE;
    rows.truncate(PAGE_SIZE);
    let next = match rows.last() {
        Some(last) if has_more => Some(encode(&key(last))),
        _ => None,
    };
    (rows, next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors_round_trip_and_garbage_is_a_422() {
        let encoded = encode(&("abc", 3));
        assert_eq!(
            decode::<(String, i32)>(Some(&encoded)).unwrap(),
            Some(("abc".to_owned(), 3))
        );
        assert!(decode::<(String, i32)>(Some("not a cursor")).is_err());
        assert_eq!(decode::<(String, i32)>(None).unwrap(), None);
    }

    #[test]
    fn a_page_holds_30_rows_and_points_past_the_last() {
        let (rows, next) = page((0..31).collect(), |n: &i32| *n);
        assert_eq!(rows.len(), 30);
        assert_eq!(decode::<i32>(next.as_deref()).unwrap(), Some(29));
        let (rows, next) = page((0..30).collect(), |n: &i32| *n);
        assert_eq!((rows.len(), next), (30, None));
    }
}
