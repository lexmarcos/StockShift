//! How a sale is paid (and a cancelled one refunded): rows of method +
//! amount that sum exactly to the total (or to what was received). Mirrors
//! the `sale_payments` / `sale_refunds` CHECKs and the deferred "adds up"
//! trigger (migrations 0021, 0024): at most one fiado row, with its
//! installment terms; refunds never fiado. Also what a customer pays
//! towards their fiado (`customer_payments`, 0024), and the card charge a
//! payment row was made with (0025) or its installments on another card
//! machine (0032).

use kernel::Money;
use time::Date;
use uuid::Uuid;

use crate::SalesRuleError;
use crate::card_charge::check_charges_once;
use crate::card_installments::CardInstallments;
use crate::installments::{InstallmentTerms, RawTerms};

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
    /// On credit, paid later in 1..12 monthly installments; needs a
    /// customer.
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

    pub const fn is_card(self) -> bool {
        matches!(self, Self::DebitCard | Self::CreditCard)
    }
}

/// A payment or refund row as the client sent it.
#[derive(Debug, Clone, Copy)]
pub struct RawPayment<'a> {
    pub method: &'a str,
    pub amount_cents: i64,
    /// Only with fiado: how it is split.
    pub installments: Option<RawTerms<'a>>,
    /// Only with a card payment: the charge made in InfinitePay's app.
    pub charge: Option<Uuid>,
    /// Required on a credit card payment without `charge`, only there.
    pub card_installments: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payment {
    pub method: PaymentMethod,
    pub amount: Money,
    /// `Some` exactly when the method is fiado.
    pub installments: Option<InstallmentTerms>,
    /// `None` on a card row = charged on another card machine.
    pub charge: Option<Uuid>,
    /// `Some` exactly on a credit card payment without `charge` (never on a
    /// refund, which doesn't ask).
    pub card_installments: Option<CardInstallments>,
}

/// A list of money rows: what a sale was paid with, or its refunds.
struct RowKind {
    field: &'static str,
    methods: &'static str,
    /// Whether a credit card row says its installments.
    asks_card_installments: bool,
}

const PAYMENTS: RowKind = RowKind {
    field: "payments",
    methods: PAYMENT_METHODS,
    asks_card_installments: true,
};
const REFUNDS: RowKind = RowKind {
    field: "refunds",
    methods: REFUND_METHODS,
    asks_card_installments: false,
};

/// A sale's payments: 0..=10 rows (none only for a total of 0), each > 0;
/// at most one fiado row, with its installment terms (1..12 installments
/// of at least 1 cent each), and terms on no other row; a card charge only
/// on card rows, each charge on one; a credit card row without one says its
/// installments on the other card machine (1..12).
///
/// ```
/// use sales_domain::{RawPayment, RawTerms, parse_payments};
/// let terms = RawTerms { count: 3, first_due_on: "2027-01-10" };
/// let fiado = [RawPayment { method: "fiado", amount_cents: 300, installments: Some(terms), charge: None, card_installments: None }];
/// assert_eq!(parse_payments(&fiado).unwrap()[0].installments.unwrap().count(), 3);
/// let bare = [RawPayment { method: "fiado", amount_cents: 300, installments: None, charge: None, card_installments: None }];
/// assert!(parse_payments(&bare).is_err());
/// ```
pub fn parse_payments(raw: &[RawPayment<'_>]) -> Result<Vec<Payment>, SalesRuleError> {
    let payments = parse_rows(&PAYMENTS, raw)?;
    let fiado_rows = payments
        .iter()
        .filter(|p| p.method == PaymentMethod::Fiado)
        .count();
    if fiado_rows > 1 {
        return Err(SalesRuleError::TooManyFiado(fiado_rows));
    }
    check_charges_once(&payments)?;
    Ok(payments)
}

/// A cancellation's refunds: like payments, never fiado (no store credit)
/// and never a card charge (card money goes back in InfinitePay's app).
pub fn parse_refunds(raw: &[RawPayment<'_>]) -> Result<Vec<Payment>, SalesRuleError> {
    let refunds = parse_rows(&REFUNDS, raw)?;
    if let Some(index) = refunds.iter().position(|p| p.charge.is_some()) {
        return Err(SalesRuleError::ChargeOnOtherRow {
            field: "refunds",
            index,
        });
    }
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

/// What a customer pays towards their fiado: cash, pix or a card, > 0; a
/// credit card with its installments.
///
/// ```
/// let paid = sales_domain::parse_received("pix", 5_000, None).unwrap();
/// assert_eq!(paid.amount.cents(), 5_000);
/// assert!(sales_domain::parse_received("fiado", 5_000, None).is_err());
/// ```
pub fn parse_received(
    method: &str,
    amount_cents: i64,
    card_installments: Option<i64>,
) -> Result<Payment, SalesRuleError> {
    let method = PaymentMethod::parse(method)
        .filter(|method| *method != PaymentMethod::Fiado)
        .ok_or_else(|| SalesRuleError::ReceivedMethod(method.to_owned()))?;
    let amount = positive(amount_cents).ok_or(SalesRuleError::ReceivedAmount(amount_cents))?;
    Ok(Payment {
        method,
        amount,
        installments: None,
        charge: None,
        card_installments: CardInstallments::of_payment("", method, None, card_installments)?,
    })
}

/// The fiado row's amount and terms, if the sale has one.
pub fn fiado_of(payments: &[Payment]) -> Option<(Money, InstallmentTerms)> {
    payments
        .iter()
        .find_map(|p| p.installments.map(|terms| (p.amount, terms)))
}

/// What fiado needs beyond its row: a customer, and a first due date from
/// the sale's date (`today`, America/Fortaleza) to a year later.
///
/// ```
/// use sales_domain::{RawPayment, RawTerms, SalesRuleError, check_fiado, parse_payments};
/// let today = time::Date::from_calendar_date(2026, time::Month::December, 10).unwrap();
/// let terms = RawTerms { count: 2, first_due_on: "2027-01-10" };
/// let paid = parse_payments(&[RawPayment { method: "fiado", amount_cents: 300, installments: Some(terms), charge: None, card_installments: None }]).unwrap();
/// assert_eq!(check_fiado(&paid, false, today), Err(SalesRuleError::FiadoNeedsCustomer));
/// assert!(check_fiado(&paid, true, today).is_ok());
/// ```
pub fn check_fiado(
    payments: &[Payment],
    has_customer: bool,
    today: Date,
) -> Result<(), SalesRuleError> {
    let Some((_, terms)) = fiado_of(payments) else {
        return Ok(());
    };
    if !has_customer {
        return Err(SalesRuleError::FiadoNeedsCustomer);
    }
    terms.check_first_due(today)
}

fn parse_rows(kind: &RowKind, raw: &[RawPayment<'_>]) -> Result<Vec<Payment>, SalesRuleError> {
    if raw.len() > MAX_PAYMENTS {
        return Err(SalesRuleError::TooManyPayments {
            field: kind.field,
            count: raw.len(),
        });
    }
    raw.iter()
        .enumerate()
        .map(|(index, row)| parse_row(kind, index, *row))
        .collect()
}

fn parse_row(kind: &RowKind, index: usize, row: RawPayment<'_>) -> Result<Payment, SalesRuleError> {
    let field = kind.field;
    let method = PaymentMethod::parse(row.method).ok_or_else(|| SalesRuleError::UnknownMethod {
        field,
        index,
        value: row.method.to_owned(),
        expected: kind.methods,
    })?;
    let amount = positive(row.amount_cents).ok_or(SalesRuleError::NonPositiveAmount {
        field,
        index,
        value: row.amount_cents,
    })?;
    let installments = terms(field, index, method, row.installments)?;
    if let Some(terms) = installments {
        // Each installment is at least 1 cent (the plan refuses otherwise).
        crate::installments::plan(amount, terms)?;
    }
    if row.charge.is_some() && !method.is_card() {
        return Err(SalesRuleError::ChargeOnOtherRow { field, index });
    }
    Ok(Payment {
        method,
        amount,
        installments,
        charge: row.charge,
        card_installments: card_installments(kind, index, method, row)?,
    })
}

fn card_installments(
    kind: &RowKind,
    index: usize,
    method: PaymentMethod,
    row: RawPayment<'_>,
) -> Result<Option<CardInstallments>, SalesRuleError> {
    let place = format!("{}[{index}].", kind.field);
    let raw = row.card_installments;
    if !kind.asks_card_installments {
        return CardInstallments::none(&place, raw).map(|()| None);
    }
    CardInstallments::of_payment(&place, method, row.charge, raw)
}

/// Terms are required on a fiado row and refused on any other.
fn terms(
    field: &'static str,
    index: usize,
    method: PaymentMethod,
    raw: Option<RawTerms<'_>>,
) -> Result<Option<InstallmentTerms>, SalesRuleError> {
    match (method, raw) {
        (PaymentMethod::Fiado, Some(raw)) => InstallmentTerms::parse(index, raw).map(Some),
        (PaymentMethod::Fiado, None) => Err(SalesRuleError::FiadoTerms { index }),
        (_, Some(_)) => Err(SalesRuleError::TermsWithoutFiado { field, index }),
        (_, None) => Ok(None),
    }
}

fn positive(cents: i64) -> Option<Money> {
    Money::from_cents(cents)
        .ok()
        .filter(|amount| *amount > Money::ZERO)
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
/// let paid = parse_payments(&[RawPayment { method: "pix", amount_cents: 900, installments: None, charge: None, card_installments: None }]).unwrap();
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
