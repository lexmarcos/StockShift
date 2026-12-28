//! A sale's request, and whether a repeated idempotency key is that request
//! again. The key alone never answers: a key used for other items, payments
//! or anything else is a 409 naming the sale it made (`KeyMade`), or
//! the seller would be told a sale was made that nobody recorded.
//!
//! The comparison reads what the first request wrote and nothing changes
//! later: the store, customer, note, day and discount on the sale's row, its
//! lines' codes (kept when it is cancelled) and its payment rows. Prices are
//! the server's, so a price changed since doesn't matter. No fingerprint is
//! stored: sales from before this rule are judged the same way.
//!
//! A new field of the request is compared or it doesn't compile
//! (`Asked::parse`, `Asked::made` and `PaymentColumns` name every field) and
//! `bin/server/tests/sale_replays.rs` walks the contract's properties.

use inventory_domain::{UnitCode, parse_unit_codes};
use kernel::Money;
use platform::db::TenantTx;
use sales_domain::{BusinessDate, Discount, Payment, parse_note, parse_payments};
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use super::Outcome;
use super::error::{Sales, SalesError};
use super::sale_read::{corrupt, sale_view};
use super::selling::NewSale;
use super::views::Sale;
use crate::infra::sale_requests::{self as requests, PaymentColumns, RecordedSale};

/// `NewSale` once its text parsed.
pub(super) struct Asked {
    pub store: Uuid,
    pub key: Uuid,
    pub codes: Vec<UnitCode>,
    pub customer: Option<Uuid>,
    pub discount: Discount,
    pub payments: Vec<Payment>,
    pub note: Option<String>,
    pub sold_on: BusinessDate,
}

impl Asked {
    /// The parts of the request that don't need the database.
    pub fn parse(input: NewSale<'_>) -> Sales<Self> {
        let NewSale {
            store_id,
            idempotency_key,
            unit_codes,
            customer_id,
            discount,
            payments,
            note,
            sold_on,
        } = input;
        Ok(Self {
            store: store_id,
            key: idempotency_key,
            codes: parse_unit_codes(&unit_codes)?,
            customer: customer_id,
            discount,
            payments: parse_payments(&payments)?,
            note: parse_note("note", note)?.map(|note| note.as_str().to_owned()),
            sold_on: BusinessDate::parse("sold_on", sold_on)?,
        })
    }

    /// Whether this request made `sale`, recorded on `recorded_on`. The day
    /// may be said now and not then: a retry on the next day names the day
    /// the first one left to the clock.
    fn made(&self, sale: &RecordedSale, recorded_on: Date) -> Sales<bool> {
        let Self {
            store,
            key: _,
            codes,
            customer,
            discount,
            payments,
            note,
            sold_on,
        } = self;
        let subtotal = Money::from_cents(sale.subtotal_cents)
            .map_err(|_| corrupt("sale subtotal", &sale.subtotal_cents.to_string()))?;
        let discount = discount.resolve(subtotal);
        let mut codes: Vec<&str> = codes.iter().map(UnitCode::as_str).collect();
        codes.sort_unstable();
        Ok(sale.store_id == *store
            && sale.customer_id == *customer
            && sale.note == *note
            && discount.is_ok_and(|asked| asked.cents() == sale.discount_cents)
            && sold_on.recorded_on(recorded_on) == Ok(sale.sold_on)
            && sale.codes == codes
            && payments
                .iter()
                .map(PaymentColumns::of)
                .eq(sale.payments.iter().cloned()))
    }
}

/// The key's sale `id` as it is now, if `asked` is the request that made it.
/// The key was found under RLS: one taken by a sale the caller can't see
/// (another store) never gets here (`KeyReused`).
pub(super) async fn replay(
    mut tx: TenantTx,
    id: Uuid,
    asked: &Asked,
    at: OffsetDateTime,
) -> Sales<Outcome<Sale>> {
    let recorded = requests::recorded(tx.conn(), id).await?;
    let recorded_on = inventory::local_date(tx.conn(), recorded.sold_at).await?;
    if !asked.made(&recorded, recorded_on)? {
        return Err(SalesError::KeyMade {
            key: asked.key,
            made: "sale",
            id,
        });
    }
    let sale = sale_view(&mut tx, id, at).await?;
    tx.commit().await?;
    Ok(Outcome::Replayed(sale))
}
