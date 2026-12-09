//! Unit codes: the short code printed on each item's QR label.
//!
//! 7 symbols from a 31-symbol alphabet without look-alikes (no 0/O, 1/I/L):
//! 6 random, then a check symbol chosen so that the weighted sum of all 7
//! symbol indexes, weights 1..7, is divisible by 31. 31 is prime and the
//! weights are distinct and non-zero mod 31, so a code with one wrong
//! symbol, or with two different symbols swapped, never passes. The SQL
//! mirror is `inventory_unit_code_is_valid` (migration 0014, test-checked).
//!
//! Example: `7K3QX9M` (indexes 5,17,1,21,28,7,18; 1·5+2·17+3·1+4·21+5·28+6·7+7·18 = 434 = 14·31).

use std::fmt;

/// The 31 symbols, in index order.
pub const CODE_ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
/// QR payload prefix, so a scanner tells our labels from other QR codes.
pub const QR_PREFIX: &str = "SS1:";
pub const CODE_LEN: usize = 7;
const RANDOM_LEN: usize = CODE_LEN - 1;
const MODULUS: u32 = 31;
/// 7 · 9 = 63 ≡ 1 (mod 31): multiplying by 9 divides by the check weight.
const INVERSE_OF_CHECK_WEIGHT: u32 = 9;
/// Largest multiple of 31 that fits a byte: bytes at or above it are
/// skipped, so every symbol is equally likely.
const UNBIASED_BYTE_LIMIT: u8 = 248;
/// How much of an invalid code an error message quotes.
const QUOTED_CHARS: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum UnitCodeError {
    #[error(
        "unit code {value:?} is malformed: expected 7 characters from {CODE_ALPHABET}, optionally prefixed by {QR_PREFIX}"
    )]
    Malformed { value: String },
    #[error("unit code {value:?} has a wrong check character: a character was mistyped or swapped")]
    CheckFailed { value: String },
}

/// A valid unit code, upper case, without the QR prefix.
///
/// ```
/// use inventory_domain::UnitCode;
/// let code = UnitCode::parse(" ss1:7k3qx9m ").unwrap();
/// assert_eq!(code.as_str(), "7K3QX9M");
/// assert_eq!(code.qr_payload(), "SS1:7K3QX9M");
/// assert!(UnitCode::parse("7K3QX9A").is_err());
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct UnitCode(String);

impl UnitCode {
    /// Accepts the bare code or the QR payload, ignoring case and
    /// surrounding whitespace (manual entry).
    pub fn parse(raw: &str) -> Result<Self, UnitCodeError> {
        let upper = raw.trim().to_ascii_uppercase();
        let bare = upper.strip_prefix(QR_PREFIX).unwrap_or(&upper);
        let malformed = || UnitCodeError::Malformed { value: quoted(raw) };
        let indexes: Vec<u32> = bare
            .chars()
            .map(symbol_index)
            .collect::<Option<_>>()
            .ok_or_else(malformed)?;
        if indexes.len() != CODE_LEN {
            return Err(malformed());
        }
        if !weighted_sum(&indexes).is_multiple_of(MODULUS) {
            return Err(UnitCodeError::CheckFailed { value: quoted(raw) });
        }
        Ok(Self(bare.to_owned()))
    }

    /// A code from random bytes (the OS RNG in production). Bytes that
    /// would bias the alphabet are skipped; `None` when fewer than 6 usable
    /// bytes remain (ask for more: 16 bytes fail with probability < 1e-9).
    ///
    /// ```
    /// use inventory_domain::UnitCode;
    /// let code = UnitCode::from_entropy(&[0, 1, 2, 3, 4, 5]).unwrap();
    /// assert_eq!(UnitCode::parse(code.as_str()).unwrap(), code);
    /// ```
    pub fn from_entropy(bytes: &[u8]) -> Option<Self> {
        let indexes: Vec<u32> = bytes
            .iter()
            .filter(|byte| **byte < UNBIASED_BYTE_LIMIT)
            .map(|byte| u32::from(*byte) % MODULUS)
            .take(RANDOM_LEN)
            .collect();
        if indexes.len() < RANDOM_LEN {
            return None;
        }
        let missing = (MODULUS - weighted_sum(&indexes) % MODULUS) % MODULUS;
        let check = missing * INVERSE_OF_CHECK_WEIGHT % MODULUS;
        let code = indexes
            .iter()
            .chain([&check])
            .map(|i| symbol(*i))
            .collect::<Option<String>>()?;
        Some(Self(code))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// What the QR label encodes: `SS1:` + the code.
    pub fn qr_payload(&self) -> String {
        format!("{QR_PREFIX}{}", self.0)
    }
}

impl fmt::Display for UnitCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

fn symbol_index(c: char) -> Option<u32> {
    let position = CODE_ALPHABET.find(c)?;
    u32::try_from(position).ok()
}

fn symbol(index: u32) -> Option<char> {
    CODE_ALPHABET.chars().nth(usize::try_from(index).ok()?)
}

/// Σ (position + 1) · index, positions counted from the left.
fn weighted_sum(indexes: &[u32]) -> u32 {
    indexes
        .iter()
        .zip(1u32..)
        .map(|(index, weight)| index * weight)
        .sum()
}

fn quoted(raw: &str) -> String {
    raw.chars().take(QUOTED_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_documented_example_is_valid_and_its_typo_is_not() {
        assert!(UnitCode::parse("7K3QX9M").is_ok());
        assert_eq!(
            UnitCode::parse("7K3QX9A"),
            Err(UnitCodeError::CheckFailed {
                value: "7K3QX9A".to_owned()
            })
        );
    }

    #[test]
    fn look_alikes_and_wrong_lengths_are_malformed() {
        for raw in [
            "7K3QX90",
            "7K3QX9",
            "7K3QX9MM",
            "",
            "SS1:",
            "SS2:7K3QX9M",
            "7K3QX9 M",
        ] {
            assert!(
                matches!(UnitCode::parse(raw), Err(UnitCodeError::Malformed { .. })),
                "{raw:?}"
            );
        }
    }

    #[test]
    fn too_little_entropy_gives_no_code() {
        assert_eq!(UnitCode::from_entropy(&[0, 1, 2, 3, 4]), None);
        assert_eq!(UnitCode::from_entropy(&[255, 0, 1, 2, 3, 4]), None);
        assert!(UnitCode::from_entropy(&[255, 0, 1, 2, 3, 4, 5]).is_some());
    }
}
