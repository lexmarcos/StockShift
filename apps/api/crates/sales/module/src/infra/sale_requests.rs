//! What a sale's request wrote: its payment rows as stored, and everything
//! of it a repeat is compared with (`app::sale_replay`).

use sales_domain::Payment;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Sales;

/// A payment as `sale_payments` stores it. Written from (`insert_payments`)
/// and compared through the same columns, so the two can't drift.
#[derive(Debug, Clone, PartialEq, Eq, sqlx::FromRow)]
pub(crate) struct PaymentColumns {
    pub method: String,
    pub amount_cents: i64,
    /// Fiado's terms (0024).
    pub installment_count: Option<i16>,
    pub first_due_on: Option<Date>,
    pub charge_id: Option<Uuid>,
    /// Unknown (`None`) on credit card rows from before 0032: a repeat of
    /// one says its installments, so it is refused, never taken as the same.
    pub card_installments: Option<i16>,
}

impl PaymentColumns {
    pub fn of(payment: &Payment) -> Self {
        let Payment {
            method,
            amount,
            installments,
            charge,
            card_installments,
        } = payment;
        Self {
            method: method.as_str().to_owned(),
            amount_cents: amount.cents(),
            installment_count: installments.map(|terms| i16::from(terms.count())),
            first_due_on: installments.map(|terms| terms.first_due_on()),
            charge_id: *charge,
            card_installments: card_installments.map(|card| i16::from(card.count())),
        }
    }
}

/// A sale as its request made it: nothing here changes once written.
pub(crate) struct RecordedSale {
    pub store_id: Uuid,
    pub customer_id: Option<Uuid>,
    pub note: Option<String>,
    pub subtotal_cents: i64,
    pub discount_cents: i64,
    pub sold_at: OffsetDateTime,
    pub sold_on: Date,
    /// Its lines', sorted; a cancelled sale keeps them.
    pub codes: Vec<String>,
    /// In the order given.
    pub payments: Vec<PaymentColumns>,
}

#[derive(sqlx::FromRow)]
struct RecordedRow {
    store_id: Uuid,
    customer_id: Option<Uuid>,
    note: Option<String>,
    subtotal_cents: i64,
    discount_cents: i64,
    sold_at: OffsetDateTime,
    sold_on: Date,
    codes: Vec<String>,
}

/// Sale `id`, which the caller found by its key.
pub(crate) async fn recorded(conn: &mut PgConnection, id: Uuid) -> Sales<RecordedSale> {
    let row: RecordedRow = sqlx::query_as(
        "SELECT s.store_id, s.customer_id, s.note, s.subtotal_cents, s.discount_cents, s.sold_at,
                s.sold_on, ARRAY(SELECT l.code FROM sale_lines l WHERE l.sale_id = s.id) AS codes
         FROM sales s WHERE s.id = $1",
    )
    .bind(id)
    .fetch_one(&mut *conn)
    .await?;
    let payments = sqlx::query_as(
        "SELECT method, amount_cents, installment_count, first_due_on, charge_id, card_installments
         FROM sale_payments WHERE sale_id = $1 ORDER BY position",
    )
    .bind(id)
    .fetch_all(conn)
    .await?;
    let mut codes = row.codes;
    codes.sort_unstable();
    Ok(RecordedSale {
        store_id: row.store_id,
        customer_id: row.customer_id,
        note: row.note,
        subtotal_cents: row.subtotal_cents,
        discount_cents: row.discount_cents,
        sold_at: row.sold_at,
        sold_on: row.sold_on,
        codes,
        payments,
    })
}
