//! How soon a lot expires, as the expiry report groups it.

/// The report looks this many days ahead.
pub const EXPIRY_HORIZON_DAYS: i32 = 90;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum ExpiryGroup {
    /// Before today: can't be sold.
    Expired,
    /// Today up to 30 days from now.
    Within30,
    /// 31 to 60 days.
    Within60,
    /// 61 to 90 days.
    Within90,
}

impl ExpiryGroup {
    /// Soonest first.
    pub const ALL: [ExpiryGroup; 4] = [
        Self::Expired,
        Self::Within30,
        Self::Within60,
        Self::Within90,
    ];

    /// `days_left` = expiry − today; `None` past the horizon.
    ///
    /// ```
    /// use inventory_domain::ExpiryGroup;
    /// assert_eq!(ExpiryGroup::of(-1), Some(ExpiryGroup::Expired));
    /// assert_eq!(ExpiryGroup::of(0), Some(ExpiryGroup::Within30)); // still sellable today
    /// assert_eq!(ExpiryGroup::of(91), None);
    /// ```
    pub const fn of(days_left: i32) -> Option<Self> {
        match days_left {
            ..0 => Some(Self::Expired),
            0..=30 => Some(Self::Within30),
            31..=60 => Some(Self::Within60),
            61..=EXPIRY_HORIZON_DAYS => Some(Self::Within90),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_group_has_its_edges() {
        let groups = [-400, -1, 0, 30, 31, 60, 61, 90, 91].map(ExpiryGroup::of);
        use ExpiryGroup::*;
        assert_eq!(
            groups,
            [
                Some(Expired),
                Some(Expired),
                Some(Within30),
                Some(Within30),
                Some(Within60),
                Some(Within60),
                Some(Within90),
                Some(Within90),
                None
            ]
        );
    }
}
