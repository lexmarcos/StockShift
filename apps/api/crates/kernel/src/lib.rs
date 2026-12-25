//! Base types shared by every module. No I/O dependencies allowed here:
//! anything in this crate must be usable from a `*-domain` crate.

pub mod calendar_date;
mod clock;
mod date_period;
mod ids;
mod money;
mod quantity;

pub use clock::{Clock, FixedClock, SystemClock};
pub use date_period::{DatePeriod, DatePeriodError, MAX_PERIOD_DAYS};
pub use ids::{TenantId, UserId};
pub use money::{Money, MoneyError};
pub use quantity::{Quantity, QuantityError};
