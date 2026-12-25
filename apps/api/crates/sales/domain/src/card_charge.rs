//! A card charge made in InfinitePay's app (migration 0025): what may be
//! charged (InfinitePay's documented minimums), the states the seller takes
//! it through, and what makes one fit a payment row of a sale. Mirrors the
//! `card_charges` CHECKs, `sales_charge_change_refusal` and
//! `sale_payments_charge_fkey`.

use kernel::Money;
use uuid::Uuid;

use crate::{Payment, PaymentMethod, SalesRuleError};

/// InfinitePay charges at least 1.00, and at least 1.00 per installment.
pub const MIN_CHARGE_CENTS: i64 = 100;
pub const MAX_CHARGE_INSTALLMENTS: u8 = 12;

/// What InfinitePay's app is asked to charge.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChargeTerms {
    method: PaymentMethod,
    amount: Money,
    installments: u8,
}

impl ChargeTerms {
    /// A debit card in 1 installment or a credit card in 1..12, at least
    /// 1.00 each.
    ///
    /// ```
    /// use sales_domain::ChargeTerms;
    /// assert_eq!(ChargeTerms::parse("credit_card", 300, 3).unwrap().installments(), 3);
    /// assert!(ChargeTerms::parse("credit_card", 299, 3).is_err());
    /// assert!(ChargeTerms::parse("debit_card", 300, 2).is_err());
    /// assert!(ChargeTerms::parse("pix", 300, 1).is_err());
    /// ```
    pub fn parse(
        method: &str,
        amount_cents: i64,
        installments: i64,
    ) -> Result<Self, SalesRuleError> {
        let method = PaymentMethod::parse(method)
            .filter(|method| method.is_card())
            .ok_or_else(|| SalesRuleError::ChargeMethod(method.to_owned()))?;
        let most = match method {
            PaymentMethod::DebitCard => 1,
            _ => MAX_CHARGE_INSTALLMENTS,
        };
        let count = u8::try_from(installments)
            .ok()
            .filter(|count| (1..=most).contains(count))
            .ok_or(SalesRuleError::ChargeInstallments {
                method: method.as_str(),
                most,
                value: installments,
            })?;
        let least = MIN_CHARGE_CENTS * i64::from(count);
        let amount = Money::from_cents(amount_cents)
            .ok()
            .filter(|amount| amount.cents() >= least)
            .ok_or(SalesRuleError::ChargeAmount {
                installments: count,
                least,
                value: amount_cents,
            })?;
        Ok(Self {
            method,
            amount,
            installments: count,
        })
    }

    pub const fn method(self) -> PaymentMethod {
        self.method
    }

    pub const fn amount(self) -> Money {
        self.amount
    }

    pub const fn installments(self) -> u8 {
        self.installments
    }
}

/// Where a charge stands, as the seller said. InfinitePay's return never
/// moves it: it says nothing of success.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ChargeStatus {
    /// Sent to InfinitePay's app; the seller hasn't answered yet.
    Open,
    /// The seller saw the charge go through.
    Approved,
    Declined,
    /// Given back in InfinitePay's app: no sale used it.
    Refunded,
}

/// Why a charge can't make a change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ChargeChangeRefused {
    #[error("it was never approved")]
    NeverApproved,
    #[error("it was already approved")]
    AlreadyApproved,
    #[error("it was already refunded")]
    AlreadyRefunded,
    #[error("it paid a sale")]
    PaidASale,
}

impl ChargeStatus {
    pub const ALL: [ChargeStatus; 4] = [Self::Open, Self::Approved, Self::Declined, Self::Refunded];

    /// The `card_charges.status` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Approved => "approved",
            Self::Declined => "declined",
            Self::Refunded => "refunded",
        }
    }

    /// ```
    /// use sales_domain::ChargeStatus;
    /// assert_eq!(ChargeStatus::parse("declined"), Some(ChargeStatus::Declined));
    /// ```
    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|status| status.as_str() == raw)
    }

    /// The status after changing to `to`; the status it already has is a
    /// no-op. The wrong button is undone by the other one; an approved
    /// charge is declined or refunded only while no sale used it, and a
    /// refunded one stays so.
    ///
    /// ```
    /// use sales_domain::ChargeStatus::{Approved, Declined, Refunded};
    /// assert_eq!(Declined.change(Approved, false), Ok(Approved));
    /// assert_eq!(Approved.change(Declined, false), Ok(Declined));
    /// assert!(Approved.change(Declined, true).is_err());
    /// assert!(Refunded.change(Approved, false).is_err());
    /// ```
    pub fn change(self, to: Self, paid_a_sale: bool) -> Result<Self, ChargeChangeRefused> {
        match (self, to) {
            (from, to) if from == to => Ok(to),
            (Self::Open | Self::Declined, Self::Approved) | (Self::Open, Self::Declined) => Ok(to),
            (Self::Approved, Self::Declined | Self::Refunded) if paid_a_sale => {
                Err(ChargeChangeRefused::PaidASale)
            }
            (Self::Approved, Self::Declined | Self::Refunded) => Ok(to),
            (Self::Approved, _) => Err(ChargeChangeRefused::AlreadyApproved),
            (Self::Refunded, _) => Err(ChargeChangeRefused::AlreadyRefunded),
            (Self::Open | Self::Declined, _) => Err(ChargeChangeRefused::NeverApproved),
        }
    }
}

/// The charge each payment row names, refusing one named twice (a charge
/// pays at most one row, ever).
pub(crate) fn check_charges_once(payments: &[Payment]) -> Result<(), SalesRuleError> {
    let mut seen: Vec<Uuid> = Vec::new();
    for (index, payment) in payments.iter().enumerate() {
        let Some(charge) = payment.charge else {
            continue;
        };
        if seen.contains(&charge) {
            return Err(SalesRuleError::ChargeTwice { index, charge });
        }
        seen.push(charge);
    }
    Ok(())
}

/// A payment row made with a charge is of the charge's method and amount.
///
/// ```
/// use sales_domain::{ChargeTerms, RawPayment, check_charge_fits, parse_payments};
/// let charge = uuid::Uuid::nil();
/// let row = RawPayment { method: "credit_card", amount_cents: 500, installments: None, charge: Some(charge), card_installments: None };
/// let paid = parse_payments(&[row]).unwrap();
/// let terms = |cents| ChargeTerms::parse("credit_card", cents, 1).unwrap();
/// assert!(check_charge_fits(0, &paid[0], charge, terms(500)).is_ok());
/// assert!(check_charge_fits(0, &paid[0], charge, terms(501)).is_err());
/// ```
pub fn check_charge_fits(
    index: usize,
    payment: &Payment,
    charge: Uuid,
    terms: ChargeTerms,
) -> Result<(), SalesRuleError> {
    if payment.method == terms.method && payment.amount == terms.amount {
        return Ok(());
    }
    Err(SalesRuleError::ChargeMismatch {
        index,
        charge,
        charged: format!(
            "{} of {} cents",
            terms.method.as_str(),
            terms.amount.cents()
        ),
        row: format!(
            "{} of {} cents",
            payment.method.as_str(),
            payment.amount.cents()
        ),
    })
}
