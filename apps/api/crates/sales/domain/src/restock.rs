//! What is running low: how much was sold lately against what is left to
//! sell (in stock and on the way), and which case is the most urgent.

use std::cmp::Ordering;

use serde::{Deserialize, Serialize};

/// Sales count for this many days, today included.
pub const RESTOCK_WINDOW_DAYS: u16 = 60;
/// Fewer sales than this say nothing about how fast it sells.
pub const MIN_SOLD_TO_RESTOCK: i64 = 2;

/// Units sold in the window against units left, of one variant in one store.
///
/// The least cover (left ÷ sold) comes first, then the most sold; compared
/// by cross-multiplication, never as a float.
///
/// ```
/// use sales_domain::RestockNeed;
/// let need = |sold, left| RestockNeed { sold, left };
/// assert!(need(2, 1).is_low());
/// assert!(!need(3, 2).is_low());
/// assert!(need(10, 1) < need(4, 1)); // a tenth left is more urgent than a quarter
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RestockNeed {
    pub sold: i64,
    pub left: i64,
}

impl RestockNeed {
    /// Sold at least [`MIN_SOLD_TO_RESTOCK`], and at most half of that left.
    pub const fn is_low(self) -> bool {
        self.sold >= MIN_SOLD_TO_RESTOCK && self.left.saturating_mul(2) <= self.sold
    }
}

impl Ord for RestockNeed {
    fn cmp(&self, other: &Self) -> Ordering {
        let cover = |need: &Self, against: &Self| i128::from(need.left) * i128::from(against.sold);
        cover(self, other)
            .cmp(&cover(other, self))
            .then_with(|| other.sold.cmp(&self.sold))
    }
}

impl PartialOrd for RestockNeed {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn need(sold: i64, left: i64) -> RestockNeed {
        RestockNeed { sold, left }
    }

    #[test]
    fn low_is_two_sold_and_at_most_half_left() {
        for (sold, left, low) in [
            (2, 0, true),
            (2, 1, true),
            (2, 2, false),
            (1, 0, false),
            (5, 2, true),
            (5, 3, false),
        ] {
            assert_eq!(need(sold, left).is_low(), low, "sold {sold}, left {left}");
        }
    }

    #[test]
    fn the_least_cover_comes_first_then_the_most_sold() {
        let mut needs = [need(4, 2), need(2, 0), need(10, 1), need(9, 0), need(8, 4)];
        needs.sort();
        assert_eq!(
            needs,
            [need(9, 0), need(2, 0), need(10, 1), need(8, 4), need(4, 2)]
        );
    }
}
