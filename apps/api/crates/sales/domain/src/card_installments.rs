//! How many installments a credit card payment was split in on a card
//! machine outside InfinitePay (migration 0032). A payment made with a card
//! charge or a payment link has them there, and debit is always one: asking
//! again could only disagree.

use uuid::Uuid;

use crate::SalesRuleError;
use crate::payment::PaymentMethod;

pub const MAX_CARD_INSTALLMENTS: u8 = 12;

/// 1..=12.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CardInstallments(u8);

impl CardInstallments {
    /// What a payment must say: required on a credit card payment without a
    /// charge, refused on any other. `place` prefixes the field's name in
    /// messages (`"payments[0]."`, or `""`).
    ///
    /// ```
    /// use sales_domain::{CardInstallments, PaymentMethod::{CreditCard, Pix}};
    /// let three = CardInstallments::of_payment("", CreditCard, None, Some(3)).unwrap();
    /// assert_eq!(three.unwrap().count(), 3);
    /// assert!(CardInstallments::of_payment("", CreditCard, None, None).is_err());
    /// assert!(CardInstallments::of_payment("", Pix, None, Some(1)).is_err());
    /// ```
    pub fn of_payment(
        place: &str,
        method: PaymentMethod,
        charge: Option<Uuid>,
        raw: Option<i64>,
    ) -> Result<Option<Self>, SalesRuleError> {
        if method != PaymentMethod::CreditCard || charge.is_some() {
            return Self::none(place, raw).map(|()| None);
        }
        let raw = raw.ok_or_else(|| SalesRuleError::CardInstallmentsMissing(place.to_owned()))?;
        u8::try_from(raw)
            .ok()
            .filter(|count| (1..=MAX_CARD_INSTALLMENTS).contains(count))
            .map(|count| Some(Self(count)))
            .ok_or_else(|| SalesRuleError::CardInstallmentCount {
                place: place.to_owned(),
                value: raw,
            })
    }

    /// Where they never go (a refund, any other payment).
    pub(crate) fn none(place: &str, raw: Option<i64>) -> Result<(), SalesRuleError> {
        match raw {
            Some(_) => Err(SalesRuleError::StrayCardInstallments(place.to_owned())),
            None => Ok(()),
        }
    }

    pub const fn count(self) -> u8 {
        self.0
    }
}
