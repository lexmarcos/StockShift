//! Port: where new unit codes come from. Production uses the OS RNG
//! (`OsUnitCodes`); tests use a scripted fake to force collisions.

use inventory_domain::UnitCode;

#[derive(Debug, thiserror::Error)]
#[error("could not generate a unit code: {0}")]
pub struct CodeSourceError(pub String);

/// A source of fresh, valid unit codes. Uniqueness is the database's job
/// (`units_code_key`); a colliding code is retried with a new one.
///
/// ```ignore
/// let code = deps.codes.next_code()?;
/// ```
pub trait UnitCodeSource: Send + Sync {
    fn next_code(&self) -> Result<UnitCode, CodeSourceError>;
}
