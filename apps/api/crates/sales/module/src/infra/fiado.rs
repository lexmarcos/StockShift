//! Reading installments (migration 0024): of one sale, or of one customer
//! over the caller's stores, with what customer payments settled of each.
//! "Today" comes from `inventory_local_date` with the API clock's instant.

use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Sales;

/// The calendar date of `at` in the company's timezone (America/Fortaleza).
pub(crate) async fn local_date(conn: &mut PgConnection, at: OffsetDateTime) -> Sales<Date> {
    let (date,): (Date,) = sqlx::query_as("SELECT inventory_local_date($1)")
        .bind(at)
        .fetch_one(conn)
        .await?;
    Ok(date)
}

#[derive(sqlx::FromRow)]
pub(crate) struct InstallmentRow {
    pub sale_id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub sold_at: OffsetDateTime,
    pub sold_on: Date,
    pub installment_count: i16,
    pub number: i16,
    pub due_on: Date,
    pub amount_cents: i64,
    pub paid_cents: i64,
    pub voided: bool,
}

const INSTALLMENTS: &str = "
    SELECT i.sale_id, i.store_id, d.name AS store_name, s.sold_at, s.sold_on,
           p.installment_count, i.number, i.due_on, i.amount_cents,
           coalesce((SELECT sum(a.amount_cents) FROM customer_payment_allocations a
                     WHERE a.tenant_id = i.tenant_id AND a.payment_id = i.payment_id
                       AND a.number = i.number), 0)::bigint AS paid_cents,
           i.voided_at IS NOT NULL AS voided
    FROM sale_installments i
    JOIN sales s ON s.tenant_id = i.tenant_id AND s.id = i.sale_id
    JOIN sale_payments p ON p.tenant_id = i.tenant_id AND p.id = i.payment_id
    JOIN inventory_store_directory() d ON d.id = i.store_id";

/// A sale's installments, by number.
pub(crate) async fn of_sale(conn: &mut PgConnection, sale: Uuid) -> Sales<Vec<InstallmentRow>> {
    let sql = format!("{INSTALLMENTS} WHERE i.sale_id = $1 ORDER BY i.number");
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(sale)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

/// A customer's installments in the caller's stores, in the order payments
/// settle them (due date, older sale, number).
pub(crate) async fn of_customer(
    conn: &mut PgConnection,
    customer: Uuid,
) -> Sales<Vec<InstallmentRow>> {
    let sql = format!(
        "{INSTALLMENTS} WHERE i.customer_id = $1
         ORDER BY i.due_on, s.sold_at, i.sale_id, i.number"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(customer)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LateRow {
    pub customer_id: Uuid,
    pub name: String,
    pub phone: Option<String>,
    pub balance_cents: i64,
    pub late_cents: i64,
    pub late_installments: i64,
    pub oldest_due_on: Date,
}

/// What a late listing asks for; `after` = (oldest due date, customer id).
pub(crate) struct LateFilter {
    pub at: OffsetDateTime,
    pub after: Option<(Date, Uuid)>,
    pub limit: i64,
}

/// Customers with installments past due in the caller's stores, the
/// longest overdue first (keyset on the oldest unpaid due date, then id).
pub(crate) async fn late(conn: &mut PgConnection, filter: &LateFilter) -> Sales<Vec<LateRow>> {
    let (after_due, after_id) = filter.after.unzip();
    let rows = sqlx::query_as(
        "WITH open AS (
           SELECT i.customer_id, i.due_on,
                  i.amount_cents - coalesce((SELECT sum(a.amount_cents)
                                             FROM customer_payment_allocations a
                                             WHERE a.tenant_id = i.tenant_id
                                               AND a.payment_id = i.payment_id
                                               AND a.number = i.number), 0)::bigint AS owed
           FROM sale_installments i WHERE i.voided_at IS NULL),
         owing AS (
           SELECT customer_id, sum(owed)::bigint AS balance_cents,
                  coalesce(sum(owed) FILTER (WHERE due_on < inventory_local_date($1)), 0)::bigint
                    AS late_cents,
                  count(*) FILTER (WHERE due_on < inventory_local_date($1)) AS late_installments,
                  min(due_on) FILTER (WHERE due_on < inventory_local_date($1)) AS oldest_due_on
           FROM open WHERE owed > 0 GROUP BY customer_id)
         SELECT o.customer_id, c.name, c.phone, o.balance_cents, o.late_cents,
                o.late_installments, o.oldest_due_on
         FROM owing o JOIN customers c ON c.id = o.customer_id
         WHERE o.late_installments > 0
           AND ($2::date IS NULL OR (o.oldest_due_on, o.customer_id) > ($2, $3::uuid))
         ORDER BY o.oldest_due_on, o.customer_id LIMIT $4",
    )
    .bind(filter.at)
    .bind(after_due)
    .bind(after_id)
    .bind(filter.limit)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
