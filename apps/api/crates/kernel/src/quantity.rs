use serde::{Deserialize, Serialize};

/// Number of units moved in one operation (a 50 ml perfume counts as 1).
/// Net content (50 ml, 300 g) is a catalog attribute, never a stock amount.
/// Always > 0: direction comes from the movement type, never from the sign,
/// so a negative quantity can't flip an entry.
///
/// ```
/// let five = kernel::Quantity::new(5).unwrap();
/// assert_eq!(five.value(), 5);
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Quantity(i64);

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum QuantityError {
    #[error("quantity must be greater than zero, got {0}")]
    NotPositive(i64),
}

impl Quantity {
    pub fn new(value: i64) -> Result<Self, QuantityError> {
        if value <= 0 {
            return Err(QuantityError::NotPositive(value));
        }
        Ok(Self(value))
    }

    pub fn value(self) -> i64 {
        self.0
    }
}

impl TryFrom<i64> for Quantity {
    type Error = QuantityError;

    fn try_from(value: i64) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

// Deserialize through `new` so invalid JSON input never becomes a Quantity.
impl<'de> Deserialize<'de> for Quantity {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = i64::deserialize(deserializer)?;
        Self::new(raw).map_err(serde::de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_positive_values() {
        assert_eq!(Quantity::new(1).map(Quantity::value), Ok(1));
    }

    #[test]
    fn rejects_zero_and_negative_values() {
        assert_eq!(Quantity::new(0), Err(QuantityError::NotPositive(0)));
        assert_eq!(Quantity::new(-3), Err(QuantityError::NotPositive(-3)));
    }

    #[test]
    fn deserialization_rejects_negative_values() {
        let parsed: Result<Quantity, _> = serde_json::from_str("-1");
        assert!(parsed.unwrap_err().to_string().contains("got -1"));
    }
}
