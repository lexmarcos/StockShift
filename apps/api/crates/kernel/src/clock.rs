use time::OffsetDateTime;

/// Source of "now". Injected so expiry and time-based rules are testable.
///
/// ```
/// use kernel::{Clock, FixedClock};
/// let clock = FixedClock(time::OffsetDateTime::UNIX_EPOCH);
/// assert_eq!(clock.now(), time::OffsetDateTime::UNIX_EPOCH);
/// ```
pub trait Clock: Send + Sync {
    fn now(&self) -> OffsetDateTime;
}

#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> OffsetDateTime {
        OffsetDateTime::now_utc()
    }
}

/// Named fake for tests: always returns the wrapped instant.
#[derive(Debug, Clone, Copy)]
pub struct FixedClock(pub OffsetDateTime);

impl Clock for FixedClock {
    fn now(&self) -> OffsetDateTime {
        self.0
    }
}
