//! Customer payments and what they settled (migrations 0024, 0033). The insert is
//! all Rust writes: the database's trigger allocates it, under the
//! customer's lock, and refuses more than the customer owes (SSPAY).

use kernel::TenantId;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Sales;

/// (payment, customer) of a visible payment made with `key`.
pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Sales<Option<(Uuid, Uuid)>> {
    let row =
        sqlx::query_as("SELECT id, customer_id FROM customer_payments WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(conn)
            .await?;
    Ok(row)
}

/// Whether the caller accesses the store (the store policy hides others).
pub(crate) async fn store_visible(conn: &mut PgConnection, store: Uuid) -> Sales<bool> {
    let (visible,): (bool,) = sqlx::query_as("SELECT EXISTS (SELECT 1 FROM stores WHERE id = $1)")
        .bind(store)
        .fetch_one(conn)
        .await?;
    Ok(visible)
}

/// A payment as inserted.
pub(crate) struct PaymentHeader<'a> {
    pub id: Uuid,
    pub store: Uuid,
    pub customer: Uuid,
    pub key: Uuid,
    pub method: &'a str,
    pub amount_cents: i64,
    pub card_installments: Option<i16>,
    pub note: Option<&'a str>,
    pub received_at: OffsetDateTime,
    pub received_on: Date,
}

/// Inserts the payment unless its key is taken (then `false`); the
/// database settles what they owe with it in the same statement.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    payment: &PaymentHeader<'_>,
) -> Sales<bool> {
    let done = sqlx::query(
        "INSERT INTO customer_payments (id, tenant_id, store_id, customer_id, idempotency_key,
                                        method, amount_cents, card_installments, note, received_at,
                                        received_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT ON CONSTRAINT customer_payments_idempotency_key DO NOTHING",
    )
    .bind(payment.id)
    .bind(tenant.as_uuid())
    .bind(payment.store)
    .bind(payment.customer)
    .bind(payment.key)
    .bind(payment.method)
    .bind(payment.amount_cents)
    .bind(payment.card_installments)
    .bind(payment.note)
    .bind(payment.received_at)
    .bind(payment.received_on)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

#[derive(sqlx::FromRow)]
pub(crate) struct PaymentRow {
    pub id: Uuid,
    pub customer_id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub method: String,
    pub amount_cents: i64,
    pub card_installments: Option<i16>,
    pub note: Option<String>,
    pub received_at: OffsetDateTime,
    pub received_on: Date,
    pub created_by: Uuid,
    pub receiver_name: String,
}

const PAYMENTS: &str = "
    SELECT p.id, p.customer_id, p.store_id, d.name AS store_name, p.method, p.amount_cents,
           p.card_installments, p.note, p.received_at, p.received_on, p.created_by,
           u.display_name AS receiver_name
    FROM customer_payments p
    JOIN inventory_store_directory() d ON d.id = p.store_id
    JOIN users u ON u.tenant_id = p.tenant_id AND u.id = p.created_by";

/// Visible payments: one (`by_customer` false) or a customer's, the latest
/// day first, then the last recorded.
pub(crate) async fn payments(
    conn: &mut PgConnection,
    id: Uuid,
    by_customer: bool,
) -> Sales<Vec<PaymentRow>> {
    let column = if by_customer { "customer_id" } else { "id" };
    let sql = format!(
        "{PAYMENTS} WHERE p.{column} = $1
         ORDER BY p.received_on DESC, p.received_at DESC, p.id DESC"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct AllocationRow {
    pub customer_payment_id: Uuid,
    pub sale_id: Uuid,
    pub number: i16,
    pub due_on: Date,
    pub amount_cents: i64,
}

/// The visible allocations of these payments, oldest due date first.
pub(crate) async fn allocations(
    conn: &mut PgConnection,
    payments: &[Uuid],
) -> Sales<Vec<AllocationRow>> {
    let rows = sqlx::query_as(
        "SELECT a.customer_payment_id, a.sale_id, a.number, i.due_on, a.amount_cents
         FROM customer_payment_allocations a
         JOIN sale_installments i ON i.tenant_id = a.tenant_id AND i.payment_id = a.payment_id
                                 AND i.number = a.number
         JOIN sales s ON s.tenant_id = i.tenant_id AND s.id = i.sale_id
         WHERE a.customer_payment_id = ANY($1)
         ORDER BY i.due_on, s.sold_at, a.sale_id, a.number",
    )
    .bind(payments)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
