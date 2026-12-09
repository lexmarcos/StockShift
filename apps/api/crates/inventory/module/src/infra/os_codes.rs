//! Adapter: unit codes from the operating system's RNG.

use inventory_domain::UnitCode;

use crate::codes::{CodeSourceError, UnitCodeSource};

/// Enough bytes that rejection sampling (8 of 256 byte values are skipped)
/// practically never runs short; if it does, draw again.
const ENTROPY_BYTES: usize = 16;
const MAX_DRAWS: usize = 4;

/// Codes from `getrandom` (the OS RNG): unpredictable, so a label can't be
/// guessed from its neighbours.
///
/// ```
/// use inventory::{OsUnitCodes, UnitCodeSource};
/// let code = OsUnitCodes.next_code().unwrap();
/// assert_eq!(code.as_str().len(), 7);
/// ```
#[derive(Debug, Clone, Copy, Default)]
pub struct OsUnitCodes;

impl UnitCodeSource for OsUnitCodes {
    fn next_code(&self) -> Result<UnitCode, CodeSourceError> {
        for _ in 0..MAX_DRAWS {
            let mut bytes = [0u8; ENTROPY_BYTES];
            getrandom::fill(&mut bytes).map_err(|error| CodeSourceError(error.to_string()))?;
            if let Some(code) = UnitCode::from_entropy(&bytes) {
                return Ok(code);
            }
        }
        Err(CodeSourceError(format!(
            "{MAX_DRAWS} draws of {ENTROPY_BYTES} bytes ran short"
        )))
    }
}
