//! Opaque keyset cursors shared by the modules' listings: base64url of a
//! small JSON value. Clients pass back `next_cursor` as-is; anything else
//! is refused (each module turns [`InvalidCursor`] into its 422).

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Serialize;
use serde::de::DeserializeOwned;

/// A cursor the server didn't hand out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("cursor is invalid: pass next_cursor from the previous page")]
pub struct InvalidCursor;

/// ```
/// let cursor = platform::cursor::encode(&("maria", 3));
/// let back: Option<(String, i32)> = platform::cursor::decode(Some(&cursor)).unwrap();
/// assert_eq!(back, Some(("maria".to_owned(), 3)));
/// ```
pub fn encode<T: Serialize>(key: &T) -> String {
    URL_SAFE_NO_PAD.encode(serde_json::to_vec(key).unwrap_or_default())
}

pub fn decode<T: DeserializeOwned>(raw: Option<&str>) -> Result<Option<T>, InvalidCursor> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    let bytes = URL_SAFE_NO_PAD.decode(raw).map_err(|_| InvalidCursor)?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| InvalidCursor)
}

/// Keeps the first `size` of `rows` (fetched with one extra row) and the
/// cursor of the last kept one when more exist.
pub fn page<T, K: Serialize>(
    mut rows: Vec<T>,
    size: usize,
    key: impl Fn(&T) -> K,
) -> (Vec<T>, Option<String>) {
    let has_more = rows.len() > size;
    rows.truncate(size);
    let next = match rows.last() {
        Some(last) if has_more => Some(encode(&key(last))),
        _ => None,
    };
    (rows, next)
}

/// The page after `after` of a listing sorted here rather than in SQL (its
/// order needs names or sums the query doesn't have): sorts `keyed`, keeps
/// the first `size` past the cursor's key, and points past the last one.
/// Keys must be unique, or rows with the last one's key are skipped.
///
/// ```
/// use platform::cursor::page_sorted;
/// let rows = || vec![(3, "c"), (1, "a"), (2, "b")];
/// let (first, next) = page_sorted(rows(), None, 2);
/// assert_eq!((first, next.is_some()), (vec!["a", "b"], true));
/// assert_eq!(page_sorted(rows(), Some(&2), 2), (vec!["c"], None));
/// ```
pub fn page_sorted<K: Ord + Serialize, T>(
    mut keyed: Vec<(K, T)>,
    after: Option<&K>,
    size: usize,
) -> (Vec<T>, Option<String>) {
    keyed.retain(|(key, _)| after.is_none_or(|after| key > after));
    keyed.sort_by(|a, b| a.0.cmp(&b.0));
    let has_more = keyed.len() > size;
    keyed.truncate(size);
    let next = match keyed.last() {
        Some((key, _)) if has_more => Some(encode(key)),
        _ => None,
    };
    (keyed.into_iter().map(|(_, item)| item).collect(), next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garbage_is_refused_and_none_is_no_cursor() {
        assert_eq!(
            decode::<(String, i32)>(Some("not a cursor")),
            Err(InvalidCursor)
        );
        assert_eq!(decode::<(String, i32)>(None), Ok(None));
    }

    #[test]
    fn a_page_keeps_size_rows_and_points_past_the_last() {
        let (rows, next) = page((0..4).collect(), 3, |n: &i32| *n);
        assert_eq!(rows, [0, 1, 2]);
        assert_eq!(decode::<i32>(next.as_deref()), Ok(Some(2)));
        let (rows, next) = page((0..3).collect(), 3, |n: &i32| *n);
        assert_eq!((rows.len(), next), (3, None));
    }
}
