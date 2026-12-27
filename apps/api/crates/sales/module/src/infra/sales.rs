//! Writing sales, their lines, payments and refunds (migration 0021).
//! Payments carry fiado terms (0024), a card charge (0025) or the
//! installments made on another card machine (0032); the sale, the day it
//! was made (0033).

use inventory::SaleUnit;
use kernel::TenantId;
use platform::auth::cost::CostCents;
use sales_domain::{Payment, SaleTotals};
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use super::sale_requests::PaymentColumns;
use crate::app::error::Sales;

pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Sales<Option<Uuid>> {
    let row: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM sales WHERE idempotency_key = $1")
        .bind(key)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|(id,)| id))
}

/// A sale's header as inserted.
pub(crate) struct SaleHeader<'a> {
    pub id: Uuid,
    pub store: Uuid,
    pub key: Uuid,
    pub customer: Option<Uuid>,
    pub totals: SaleTotals,
    pub note: Option<&'a str>,
    pub sold_at: OffsetDateTime,
    pub sold_on: Date,
}

/// Inserts the sale unless its idempotency key is taken (then `false`).
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    sale: &SaleHeader<'_>,
) -> Sales<bool> {
    let done = sqlx::query(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, customer_id, subtotal_cents,
                            discount_cents, total_cents, note, sold_at, sold_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT ON CONSTRAINT sales_idempotency_key DO NOTHING",
    )
    .bind(sale.id)
    .bind(tenant.as_uuid())
    .bind(sale.store)
    .bind(sale.key)
    .bind(sale.customer)
    .bind(sale.totals.subtotal.cents())
    .bind(sale.totals.discount.cents())
    .bind(sale.totals.total.cents())
    .bind(sale.note)
    .bind(sale.sold_at)
    .bind(sale.sold_on)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// One line per sold unit: its facts, the price it sold for and its cost
/// (checked against the unit by `sale_lines_unit_fkey`).
pub(crate) async fn insert_lines(
    conn: &mut PgConnection,
    tenant: TenantId,
    (sale, store): (Uuid, Uuid),
    units: &[SaleUnit],
) -> Sales<()> {
    let ids: Vec<Uuid> = units.iter().map(|u| u.unit_id).collect();
    let codes: Vec<&str> = units.iter().map(|u| u.code.as_str()).collect();
    let variants: Vec<Uuid> = units.iter().map(|u| u.variant.id).collect();
    let lots: Vec<Uuid> = units.iter().map(|u| u.lot.id).collect();
    let prices: Vec<i64> = units.iter().map(|u| u.price.cents()).collect();
    let costs: Vec<CostCents> = units.iter().map(|u| u.cost).collect();
    sqlx::query(
        "INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                                 unit_price_cents, unit_cost_cents)
         SELECT $1, $2, $3, l.* FROM unnest($4::uuid[], $5::text[], $6::uuid[], $7::uuid[],
                                            $8::bigint[], $9::bigint[]) AS l",
    )
    .bind(tenant.as_uuid())
    .bind(sale)
    .bind(store)
    .bind(ids)
    .bind(codes)
    .bind(variants)
    .bind(lots)
    .bind(prices)
    .bind(costs)
    .execute(conn)
    .await?;
    Ok(())
}

/// Payment rows, in the order given; a fiado row carries its terms (the
/// database writes its installments from them).
pub(crate) async fn insert_payments(
    conn: &mut PgConnection,
    tenant: TenantId,
    (sale, store): (Uuid, Uuid),
    rows: &[Payment],
) -> Sales<()> {
    let rows: Vec<PaymentColumns> = rows.iter().map(PaymentColumns::of).collect();
    let positions: Vec<i16> = (0i16..).take(rows.len()).collect();
    let methods: Vec<&str> = rows.iter().map(|row| row.method.as_str()).collect();
    let amounts: Vec<i64> = rows.iter().map(|row| row.amount_cents).collect();
    let counts: Vec<Option<i16>> = rows.iter().map(|row| row.installment_count).collect();
    let firsts: Vec<Option<Date>> = rows.iter().map(|row| row.first_due_on).collect();
    let charges: Vec<Option<Uuid>> = rows.iter().map(|row| row.charge_id).collect();
    let cards: Vec<Option<i16>> = rows.iter().map(|row| row.card_installments).collect();
    sqlx::query(
        "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents,
                                    installment_count, first_due_on, charge_id,
                                    card_installments)
         SELECT uuidv7(), $1, $2, $3, r.*
         FROM unnest($4::smallint[], $5::text[], $6::bigint[], $7::smallint[], $8::date[],
                     $9::uuid[], $10::smallint[]) AS r",
    )
    .bind(tenant.as_uuid())
    .bind(sale)
    .bind(store)
    .bind(positions)
    .bind(methods)
    .bind(amounts)
    .bind(counts)
    .bind(firsts)
    .bind(charges)
    .bind(cards)
    .execute(conn)
    .await?;
    Ok(())
}

/// Refund rows of a cancellation, in the order given.
pub(crate) async fn insert_refunds(
    conn: &mut PgConnection,
    tenant: TenantId,
    (sale, store): (Uuid, Uuid),
    rows: &[Payment],
) -> Sales<()> {
    let (positions, methods, amounts) = money_columns(rows);
    sqlx::query(
        "INSERT INTO sale_refunds (tenant_id, sale_id, store_id, position, method, amount_cents)
         SELECT $1, $2, $3, r.* FROM unnest($4::smallint[], $5::text[], $6::bigint[]) AS r",
    )
    .bind(tenant.as_uuid())
    .bind(sale)
    .bind(store)
    .bind(positions)
    .bind(methods)
    .bind(amounts)
    .execute(conn)
    .await?;
    Ok(())
}

/// (position, method, amount) columns of money rows.
fn money_columns(rows: &[Payment]) -> (Vec<i16>, Vec<&'static str>, Vec<i64>) {
    let positions: Vec<i16> = (0i16..).take(rows.len()).collect();
    let methods = rows.iter().map(|row| row.method.as_str()).collect();
    let amounts = rows.iter().map(|row| row.amount.cents()).collect();
    (positions, methods, amounts)
}

/// The cancellation: locks the sale row (lock order: sale, then its units).
/// `false` when the sale isn't visible; a cancelled one → SSSAL.
pub(crate) async fn cancel(
    conn: &mut PgConnection,
    sale: Uuid,
    (status, reason): (&str, Option<&str>),
) -> Sales<bool> {
    let done = sqlx::query("UPDATE sales SET status = $2, cancel_reason = $3 WHERE id = $1")
        .bind(sale)
        .bind(status)
        .bind(reason)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// What the cancellation must give back (`sales_received_cents`, 0021).
pub(crate) async fn received(conn: &mut PgConnection, sale: Uuid) -> Sales<i64> {
    let (cents,): (i64,) = sqlx::query_as("SELECT sales_received_cents($1)")
        .bind(sale)
        .fetch_one(conn)
        .await?;
    Ok(cents)
}

/// The store of a visible sale.
pub(crate) async fn store_of(conn: &mut PgConnection, sale: Uuid) -> Sales<Option<Uuid>> {
    let row: Option<(Uuid,)> = sqlx::query_as("SELECT store_id FROM sales WHERE id = $1")
        .bind(sale)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|(id,)| id))
}

/// Whether the customer is visible (same company).
pub(crate) async fn customer_exists(conn: &mut PgConnection, id: Uuid) -> Sales<bool> {
    let (exists,): (bool,) =
        sqlx::query_as("SELECT EXISTS (SELECT 1 FROM customers WHERE id = $1)")
            .bind(id)
            .fetch_one(conn)
            .await?;
    Ok(exists)
}
