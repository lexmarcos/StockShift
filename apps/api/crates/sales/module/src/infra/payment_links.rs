//! Writing payment_links and their units (migration 0026), and the
//! database's functions that turn a paid one into a sale (0027).

use inventory::SaleUnit;
use kernel::TenantId;
use sales_domain::{OrderRef, PaymentMethod, SaleTotals};
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::Sales;
use crate::gateway::CheckoutUrl;

/// A link as inserted.
pub(crate) struct NewLinkRow<'a> {
    pub id: Uuid,
    pub store: Uuid,
    pub key: Uuid,
    pub order_ref: OrderRef,
    pub customer: Option<Uuid>,
    pub description: String,
    pub totals: SaleTotals,
    pub note: Option<&'a str>,
    pub created_at: OffsetDateTime,
    pub expires_at: OffsetDateTime,
}

/// Inserts the link of `unit_count` units unless its idempotency key is
/// taken (then `false`).
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    link: &NewLinkRow<'_>,
    unit_count: usize,
) -> Sales<bool> {
    let done = sqlx::query(
        "INSERT INTO payment_links (id, tenant_id, store_id, idempotency_key, order_ref, customer_id,
                                    description, unit_count, subtotal_cents, discount_cents,
                                    total_cents, note, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT ON CONSTRAINT payment_links_idempotency_key DO NOTHING",
    )
    .bind(link.id)
    .bind(tenant.as_uuid())
    .bind(link.store)
    .bind(link.key)
    .bind(link.order_ref.as_str())
    .bind(link.customer)
    .bind(&link.description)
    .bind(i16::try_from(unit_count).unwrap_or(i16::MAX))
    .bind(link.totals.subtotal.cents())
    .bind(link.totals.discount.cents())
    .bind(link.totals.total.cents())
    .bind(link.note)
    .bind(link.created_at)
    .bind(link.expires_at)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// The link's units at the price each has now, in the order given (code
/// order, as they were locked). The database refuses one that can't be
/// reserved (SSUNT): `UnitsForSale::explain` names it.
pub(crate) async fn insert_units(
    conn: &mut PgConnection,
    tenant: TenantId,
    (link, store): (Uuid, Uuid),
    units: &[SaleUnit],
) -> Result<(), sqlx::Error> {
    let ids: Vec<Uuid> = units.iter().map(|u| u.unit_id).collect();
    let codes: Vec<&str> = units.iter().map(|u| u.code.as_str()).collect();
    let variants: Vec<Uuid> = units.iter().map(|u| u.variant.id).collect();
    let lots: Vec<Uuid> = units.iter().map(|u| u.lot.id).collect();
    let prices: Vec<i64> = units.iter().map(|u| u.price.cents()).collect();
    sqlx::query(
        "INSERT INTO payment_link_units (tenant_id, link_id, store_id, unit_id, code, variant_id,
                                         lot_id, unit_price_cents)
         SELECT $1, $2, $3, u.* FROM unnest($4::uuid[], $5::text[], $6::uuid[], $7::uuid[],
                                            $8::bigint[]) AS u",
    )
    .bind(tenant.as_uuid())
    .bind(link)
    .bind(store)
    .bind(ids)
    .bind(codes)
    .bind(variants)
    .bind(lots)
    .bind(prices)
    .execute(conn)
    .await?;
    Ok(())
}

/// Keeps InfinitePay's address, unless the link already has one (a repeat of
/// the request got there first) or stopped waiting: then nothing changes.
pub(crate) async fn set_url(conn: &mut PgConnection, id: Uuid, url: &CheckoutUrl) -> Sales<()> {
    sqlx::query(
        "UPDATE payment_links SET url = $2 WHERE id = $1 AND url IS NULL AND status = 'waiting'",
    )
    .bind(id)
    .bind(url.as_str())
    .execute(conn)
    .await?;
    Ok(())
}

/// The seller saw that the link was paid: it makes its sale, or turns paid
/// with why not (`sales_settle_payment_link`, 0027). `false`: not visible.
pub(crate) async fn settle(
    conn: &mut PgConnection,
    id: Uuid,
    method: PaymentMethod,
    at: OffsetDateTime,
) -> Sales<bool> {
    let (status,): (Option<String>,) =
        sqlx::query_as("SELECT sales_settle_payment_link($1, $2, 'seller', $3)")
            .bind(id)
            .bind(at)
            .bind(method.as_str())
            .fetch_one(conn)
            .await?;
    Ok(status.is_some())
}

/// Tries the sale of a paid link again. `false`: not visible.
pub(crate) async fn sell(conn: &mut PgConnection, id: Uuid, at: OffsetDateTime) -> Sales<bool> {
    let (status,): (Option<String>,) = sqlx::query_as("SELECT sales_sell_payment_link($1, $2)")
        .bind(id)
        .bind(at)
        .fetch_one(conn)
        .await?;
    Ok(status.is_some())
}

/// Cancelled already, or not visible: nothing changes.
pub(crate) async fn give_up(conn: &mut PgConnection, id: Uuid, at: OffsetDateTime) -> Sales<()> {
    sqlx::query(
        "UPDATE payment_links SET status = 'cancelled', decided_at = $2
         WHERE id = $1 AND status <> 'cancelled'",
    )
    .bind(id)
    .bind(at)
    .execute(conn)
    .await?;
    Ok(())
}

/// Refunded already, or not visible: nothing changes.
pub(crate) async fn refund(conn: &mut PgConnection, id: Uuid, at: OffsetDateTime) -> Sales<()> {
    sqlx::query(
        "UPDATE payment_links SET status = 'refunded', refunded_at = $2
         WHERE id = $1 AND status <> 'refunded'",
    )
    .bind(id)
    .bind(at)
    .execute(conn)
    .await?;
    Ok(())
}
