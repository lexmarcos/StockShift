//! How a sale is paid (and a cancelled one refunded): rows of method +
//! amount that sum exactly to the total (or to what was received). Mirrors
//! the `sale_payments` / `sale_refunds` CHECKs and the deferred "adds up"
//! trigger (migration 0021).

use kernel::Money;

use crate::SalesRuleError;

/// At most this many payment (or refund) rows per sale (`position` 0..9).
pub const MAX_PAYMENTS: usize = 10;

const REFUND_METHODS: &str = "cash, pix, debit_card or credit_card";
const PAYMENT_METHODS: &str = "cash, pix, debit_card, credit_card or fiado";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PaymentMethod {
    Cash,
    Pix,
    DebitCard,
    CreditCard,
    /// On credit, paid later in installments. Refused until installments
    /// exist (CHECK `sale_payments_no_fiado_yet`).
    Fiado,
}

impl PaymentMethod {
    pub const ALL: [PaymentMethod; 5] = [
        Self::Cash,
        Self::Pix,
        Self::DebitCard,
        Self::CreditCard,
        Self::Fiado,
    ];

    /// The `sale_payments.method` value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Cash => "cash",
            Self::Pix => "pix",
            Self::DebitCard => "debit_card",
            Self::CreditCard => "credit_card",
            Self::Fiado => "fiado",
        }
    }

    /// ```
    /// use sales_domain::PaymentMethod;
    /// assert_eq!(PaymentMethod::parse("pix"), Some(PaymentMethod::Pix));
    /// assert_eq!(PaymentMethod::parse("cheque"), None);
    /// ```
    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|method| method.as_str() == raw)
    }
}

/// A payment or refund row as the client sent it.
#[derive(Debug, Clone, Copy)]
pub struct RawPayment<'a> {
    pub method: &'a str,
    pub amount_cents: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payment {
    pub method: PaymentMethod,
    pub amount: Money,
}

/// A sale's payments: 0..=10 rows (none only for a total of 0), each > 0.
/// Fiado is refused for now ("fiado is not available yet").
///
/// ```
/// use sales_domain::{RawPayment, SalesRuleError, parse_payments};
/// let fiado = [RawPayment { method: "fiado", amount_cents: 100 }];
/// assert_eq!(parse_payments(&fiado).unwrap_err(), SalesRuleError::FiadoNotYet);
/// ```
pub fn parse_payments(raw: &[RawPayment<'_>]) -> Result<Vec<Payment>, SalesRuleError> {
    let payments = parse_rows("payments", raw, PAYMENT_METHODS)?;
    if payments.iter().any(|p| p.method == PaymentMethod::Fiado) {
        return Err(SalesRuleError::FiadoNotYet);
    }
    Ok(payments)
}

/// A cancellation's refunds: like payments, never fiado (no store credit).
pub fn parse_refunds(raw: &[RawPayment<'_>]) -> Result<Vec<Payment>, SalesRuleError> {
    let refunds = parse_rows("refunds", raw, REFUND_METHODS)?;
    let fiado = refunds
        .iter()
        .position(|p| p.method == PaymentMethod::Fiado);
    match fiado {
        Some(index) => Err(SalesRuleError::UnknownMethod {
            field: "refunds",
            index,
            value: PaymentMethod::Fiado.as_str().to_owned(),
            expected: REFUND_METHODS,
        }),
        None => Ok(refunds),
    }
}

fn parse_rows(
    field: &'static str,
    raw: &[RawPayment<'_>],
    expected: &'static str,
) -> Result<Vec<Payment>, SalesRuleError> {
    if raw.len() > MAX_PAYMENTS {
        return Err(SalesRuleError::TooManyPayments {
            field,
            count: raw.len(),
        });
    }
    raw.iter()
        .enumerate()
        .map(|(index, row)| parse_row(field, index, *row, expected))
        .collect()
}

fn parse_row(
    field: &'static str,
    index: usize,
    row: RawPayment<'_>,
    expected: &'static str,
) -> Result<Payment, SalesRuleError> {
    let method = PaymentMethod::parse(row.method).ok_or_else(|| SalesRuleError::UnknownMethod {
        field,
        index,
        value: row.method.to_owned(),
        expected,
    })?;
    let amount = Money::from_cents(row.amount_cents)
        .ok()
        .filter(|amount| *amount > Money::ZERO)
        .ok_or(SalesRuleError::NonPositiveAmount {
            field,
            index,
            value: row.amount_cents,
        })?;
    Ok(Payment { method, amount })
}

fn sum(rows: &[Payment]) -> Result<Money, SalesRuleError> {
    rows.iter()
        .try_fold(Money::ZERO, |sum, row| sum.plus(row.amount))
        .map_err(|error| SalesRuleError::Overflow(error.to_string()))
}

/// The payments must sum exactly to the total.
///
/// ```
/// use kernel::Money;
/// use sales_domain::{RawPayment, parse_payments, settle_payments};
/// let paid = parse_payments(&[RawPayment { method: "pix", amount_cents: 900 }]).unwrap();
/// let refused = settle_payments(Money::from_cents(1_000).unwrap(), &paid).unwrap_err();
/// assert_eq!(refused.to_string(), "payments add up to 900 cents but the total is 1000 cents");
/// ```
pub fn settle_payments(total: Money, payments: &[Payment]) -> Result<(), SalesRuleError> {
    let paid = sum(payments)?;
    if paid != total {
        return Err(SalesRuleError::PaymentsMismatch {
            paid: paid.cents(),
            total: total.cents(),
        });
    }
    Ok(())
}

/// The refunds must give back exactly what was received.
pub fn settle_refunds(received: Money, refunds: &[Payment]) -> Result<(), SalesRuleError> {
    let refunded = sum(refunds)?;
    if refunded != received {
        return Err(SalesRuleError::RefundsMismatch {
            refunded: refunded.cents(),
            received: received.cents(),
        });
    }
    Ok(())
}
