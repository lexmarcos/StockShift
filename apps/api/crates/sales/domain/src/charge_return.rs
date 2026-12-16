//! What InfinitePay's app brings back to our page, and the reference that
//! ties it to a charge. Both arrive on a route with no session, so the
//! shapes are exact (mirrors `sales_order_ref_is_valid`,
//! `sales_card_aut_is_valid`, `sales_card_brand_is_valid`, migration 0025)
//! and nothing here prints its content: not `Debug`, not the errors.

use std::fmt;

use crate::SalesRuleError;

const REF_PREFIX: &str = "ss-";
/// 32 symbols (5 bits each, no bias from a random byte): digits and
/// lowercase letters without 0, 1, l and o.
const REF_ALPHABET: &[u8; 32] = b"23456789abcdefghijkmnpqrstuvwxyz";
/// Random symbols of a ref, one per byte of entropy.
pub const ORDER_REF_ENTROPY_BYTES: usize = 19;
const BITS_PER_SYMBOL: usize = 5;

// InfinitePay's app was seen handling 22 characters; knowing a ref is
// enough to fill a charge's codes, so it must be out of guessing's reach.
const _: () = assert!(
    REF_PREFIX.len() + ORDER_REF_ENTROPY_BYTES <= 22
        && ORDER_REF_ENTROPY_BYTES * BITS_PER_SYMBOL >= 90
);

const MAX_AUT_CHARS: usize = 20;
const MAX_BRAND_CHARS: usize = 30;

/// The `order_id` of a charge in InfinitePay's app.
#[derive(Clone, PartialEq, Eq)]
pub struct OrderRef(String);

impl OrderRef {
    /// ```
    /// let order_ref = sales_domain::OrderRef::from_entropy([0; 19]);
    /// assert_eq!(order_ref.as_str(), "ss-2222222222222222222");
    /// ```
    pub fn from_entropy(bytes: [u8; ORDER_REF_ENTROPY_BYTES]) -> Self {
        let symbols = bytes.iter().filter_map(|byte| {
            let symbol = REF_ALPHABET.get(usize::from(byte % 32))?;
            Some(char::from(*symbol))
        });
        Self(REF_PREFIX.chars().chain(symbols).collect())
    }

    /// Exactly the shape `from_entropy` makes, nothing normalized.
    ///
    /// ```
    /// use sales_domain::OrderRef;
    /// assert!(OrderRef::parse("ss-2222222222222222222").is_ok());
    /// assert!(OrderRef::parse("SS-2222222222222222222").is_err());
    /// ```
    pub fn parse(raw: &str) -> Result<Self, SalesRuleError> {
        let symbols = raw.strip_prefix(REF_PREFIX).unwrap_or_default().as_bytes();
        if symbols.len() != ORDER_REF_ENTROPY_BYTES
            || !symbols.iter().all(|b| REF_ALPHABET.contains(b))
        {
            return Err(SalesRuleError::OrderRef);
        }
        Ok(Self(raw.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for OrderRef {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("OrderRef([REDACTED])")
    }
}

/// The codes of a return besides the nsu (a UUID): the authorization code
/// and the card's brand, when InfinitePay sent one.
#[derive(Clone, PartialEq, Eq)]
pub struct ReturnCodes {
    aut: String,
    card_brand: Option<String>,
}

impl ReturnCodes {
    /// ```
    /// use sales_domain::ReturnCodes;
    /// assert_eq!(ReturnCodes::parse("QDSLRR", Some("visa")).unwrap().aut(), "QDSLRR");
    /// assert!(ReturnCodes::parse("QD SLRR", None).is_err());
    /// assert!(ReturnCodes::parse("QDSLRR", Some("")).is_err());
    /// ```
    pub fn parse(aut: &str, card_brand: Option<&str>) -> Result<Self, SalesRuleError> {
        if !fits(aut, MAX_AUT_CHARS, "") {
            return Err(SalesRuleError::ReturnAut);
        }
        if card_brand.is_some_and(|brand| !fits(brand, MAX_BRAND_CHARS, " _-")) {
            return Err(SalesRuleError::ReturnBrand);
        }
        Ok(Self {
            aut: aut.to_owned(),
            card_brand: card_brand.map(str::to_owned),
        })
    }

    pub fn aut(&self) -> &str {
        &self.aut
    }

    pub fn card_brand(&self) -> Option<&str> {
        self.card_brand.as_deref()
    }
}

impl fmt::Debug for ReturnCodes {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ReturnCodes([REDACTED])")
    }
}

/// 1..=`most` ASCII letters, digits or characters of `also`.
fn fits(text: &str, most: usize, also: &str) -> bool {
    (1..=most).contains(&text.len())
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || also.contains(c))
}
