//! Opaque keyset cursors (`platform::cursor`) at the inventory's page size;
//! an invalid cursor is a 422.

use platform::cursor;
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::error::{Inventory, InventoryError};

pub(crate) const PAGE_SIZE: usize = 30;

/// Only the round-trip test below encodes directly; pages go through `page`.
#[cfg(test)]
pub(crate) fn encode<T: Serialize>(key: &T) -> String {
    cursor::encode(key)
}

pub(crate) fn decode<T: DeserializeOwned>(raw: Option<&str>) -> Inventory<Option<T>> {
    cursor::decode(raw).map_err(|invalid| InventoryError::Invalid(invalid.to_string()))
}

/// Keeps the first `PAGE_SIZE` of `rows` (fetched with one extra row) and
/// the cursor of the last kept one when more exist.
pub(crate) fn page<T, K: Serialize>(
    rows: Vec<T>,
    key: impl Fn(&T) -> K,
) -> (Vec<T>, Option<String>) {
    cursor::page(rows, PAGE_SIZE, key)
}

/// `platform::cursor::page_sorted` at the inventory's page size.
pub(crate) fn page_sorted<K: Ord + Serialize, T>(
    keyed: Vec<(K, T)>,
    after: Option<&K>,
) -> (Vec<T>, Option<String>) {
    cursor::page_sorted(keyed, after, PAGE_SIZE)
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
