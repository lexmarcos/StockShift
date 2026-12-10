//! What a customer pays settles their open installments, oldest first.
//! Mirrors migration 0024: the database allocates (`sales_allocate`, called
//! by the payment trigger under the customer's lock with the installments
//! in [`DueOrder`]); this is the same rule, pure, for tests and previews.

use kernel::Money;
use time::{Date, OffsetDateTime};

use crate::SalesRuleError;

/// Which open installment a payment settles first: the earliest due date,
/// then the older sale (sold earlier, then the lower id), then the lower
/// installment number. The SQL orders by `(due_on, sold_at, sale_id,
/// number)`; `sale` is the sale id as a big-endian `u128`, which orders
/// like PostgreSQL's `uuid`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct DueOrder {
    pub due_on: Date,
    pub sold_at: OffsetDateTime,
    pub sale: u128,
    pub number: u8,
}

/// Splits `amount` over what each installment still owes, in the order
/// given (oldest first): each gets all it owes until the money runs out,
/// the last one touched may get part. More than the total owed is refused,
/// naming both. The result has one share per installment, zeros included.
///
/// ```
/// use kernel::Money;
/// use sales_domain::allocate;
/// let cents = |c| Money::from_cents(c).unwrap();
/// let shares = allocate(cents(150), &[cents(100), cents(100), cents(100)]).unwrap();
/// assert_eq!(shares, [cents(100), cents(50), cents(0)]);
/// let refused = allocate(cents(301), &[cents(100), cents(100), cents(100)]).unwrap_err();
/// assert_eq!(refused.to_string(), "a payment of 301 cents is more than the 300 cents the customer owes");
/// ```
pub fn allocate(amount: Money, owed: &[Money]) -> Result<Vec<Money>, SalesRuleError> {
    let total = owed
        .iter()
        .try_fold(Money::ZERO, |sum, each| sum.plus(*each))
        .map_err(|error| SalesRuleError::Overflow(error.to_string()))?;
    if amount > total {
        return Err(SalesRuleError::Overpayment {
            amount: amount.cents(),
            owed: total.cents(),
        });
    }
    let mut left = amount.cents();
    Ok(owed
        .iter()
        .map(|each| {
            let share = left.min(each.cents());
            left -= share;
            Money::from_cents(share).unwrap_or(Money::ZERO)
        })
        .collect())
}
