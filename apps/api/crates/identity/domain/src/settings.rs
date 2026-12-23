//! Company settings: choices an administrator makes once for the whole
//! company. Each type is exactly as strict as its column's CHECK (migration
//! 0029; a test in the identity module runs every value through it).

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SettingsRuleError {
    #[error("units_per_roll_label {value} is invalid: expected 1 or 2")]
    UnitsPerRollLabel { value: i64 },
}

/// How many units one physical label of the label printer's roll carries:
/// one (the code, product and expiry), or two halves she cuts apart with
/// scissors (code and expiry each), which halves the roll used.
///
/// ```
/// use identity_domain::UnitsPerRollLabel;
/// assert_eq!(UnitsPerRollLabel::parse(2).unwrap().count(), 2);
/// assert!(UnitsPerRollLabel::parse(3).is_err());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnitsPerRollLabel {
    One,
    Two,
}

impl UnitsPerRollLabel {
    /// A company that never chose prints one unit per label, as before the
    /// setting existed.
    pub const DEFAULT: Self = Self::One;

    pub fn parse(value: i64) -> Result<Self, SettingsRuleError> {
        match value {
            1 => Ok(Self::One),
            2 => Ok(Self::Two),
            _ => Err(SettingsRuleError::UnitsPerRollLabel { value }),
        }
    }

    /// The stored and serialized number.
    pub const fn count(self) -> i16 {
        match self {
            Self::One => 1,
            Self::Two => 2,
        }
    }
}

impl fmt::Display for UnitsPerRollLabel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.count())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_and_two_are_formats() {
        for value in [i64::MIN, -1, 0, 3, 255, 256, i64::MAX] {
            assert_eq!(
                UnitsPerRollLabel::parse(value),
                Err(SettingsRuleError::UnitsPerRollLabel { value })
            );
        }
        for value in [1, 2] {
            let parsed = UnitsPerRollLabel::parse(value).map(|units| i64::from(units.count()));
            assert_eq!(parsed, Ok(value));
        }
    }

    #[test]
    fn the_error_names_the_value_and_the_choices() {
        let error = UnitsPerRollLabel::parse(3).map(|_| ()).unwrap_err();
        assert_eq!(
            error.to_string(),
            "units_per_roll_label 3 is invalid: expected 1 or 2"
        );
    }
}
