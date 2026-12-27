//! Reading installments (migration 0024): of one sale, or of one customer
//! over the caller's stores, with what customer payments settled of each;
//! and what each customer owes in all, old debts (0036) included.
//! "Today" is a parameter: `inventory::local_date` of the API clock's instant.

use kernel::DatePeriod;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Sales;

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

/// The next 7 days, today included.
pub(crate) fn due_soon(today: Date) -> DatePeriod {
    DatePeriod::starting_on(today, 7)
}

/// What each customer still owes in the caller's stores, on installments and
/// old debts, voided and paid ones out. An old debt without a due date is
/// owed, never late nor due soon. $1 = today, $2 = the last day of what is due soon, $3 =
/// only this store. The one definition of owed and late behind the late list
/// and the fiado report.
const OWING: &str = "
    WITH open AS (
      SELECT i.customer_id, i.due_on, false AS old_debt,
             i.amount_cents - coalesce((SELECT sum(a.amount_cents)
                                        FROM customer_payment_allocations a
                                        WHERE a.tenant_id = i.tenant_id
                                          AND a.payment_id = i.payment_id
                                          AND a.number = i.number), 0)::bigint AS owed
      FROM sale_installments i
      WHERE i.voided_at IS NULL AND ($3::uuid IS NULL OR i.store_id = $3)
      UNION ALL
      SELECT d.customer_id, d.due_on, true,
             d.amount_cents - coalesce((SELECT sum(a.amount_cents)
                                        FROM old_debt_allocations a
                                        WHERE a.tenant_id = d.tenant_id
                                          AND a.old_debt_id = d.id), 0)::bigint
      FROM old_debts d
      WHERE d.voided_at IS NULL AND ($3::uuid IS NULL OR d.store_id = $3)),
    owing AS (
      SELECT customer_id, sum(owed)::bigint AS balance_cents,
             coalesce(sum(owed) FILTER (WHERE due_on < $1), 0)::bigint AS late_cents,
             count(*) FILTER (WHERE due_on < $1 AND NOT old_debt) AS late_installments,
             count(*) FILTER (WHERE due_on < $1 AND old_debt) AS late_old_debts,
             min(due_on) FILTER (WHERE due_on < $1) AS oldest_due_on,
             coalesce(sum(owed) FILTER (WHERE due_on BETWEEN $1 AND $2), 0)::bigint
               AS due_soon_cents,
             min(due_on) FILTER (WHERE due_on >= $1) AS next_due_on
      FROM open WHERE owed > 0 GROUP BY customer_id)";

#[derive(sqlx::FromRow)]
pub(crate) struct LateRow {
    pub customer_id: Uuid,
    pub name: String,
    pub phone: Option<String>,
    pub balance_cents: i64,
    pub late_cents: i64,
    pub late_installments: i64,
    pub late_old_debts: i64,
    pub oldest_due_on: Date,
}

/// What a late listing asks for; `after` = (oldest due date, customer id).
pub(crate) struct LateFilter {
    pub today: Date,
    pub after: Option<(Date, Uuid)>,
    pub limit: i64,
}

/// Customers with something past due in the caller's stores, the longest
/// overdue first (keyset on the oldest unpaid due date, then id).
pub(crate) async fn late(conn: &mut PgConnection, filter: &LateFilter) -> Sales<Vec<LateRow>> {
    let (after_due, after_id) = filter.after.unzip();
    let sql = format!(
        "{OWING}
         SELECT o.customer_id, c.name, c.phone, o.balance_cents, o.late_cents,
                o.late_installments, o.late_old_debts, o.oldest_due_on
         FROM owing o JOIN customers c ON c.id = o.customer_id
         WHERE o.oldest_due_on IS NOT NULL
           AND ($4::date IS NULL OR (o.oldest_due_on, o.customer_id) > ($4, $5::uuid))
         ORDER BY o.oldest_due_on, o.customer_id LIMIT $6"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(filter.today)
        .bind(due_soon(filter.today).to())
        .bind(None::<Uuid>)
        .bind(after_due)
        .bind(after_id)
        .bind(filter.limit)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct OwingRow {
    pub customer_id: Uuid,
    pub name: String,
    pub phone: Option<String>,
    pub balance_cents: i64,
    pub late_cents: i64,
    pub late_installments: i64,
    pub late_old_debts: i64,
    /// The oldest unpaid date already past.
    pub oldest_due_on: Option<Date>,
    /// Due in the days of [`due_soon`].
    pub due_soon_cents: i64,
    /// The first unpaid date still to come, today included.
    pub next_due_on: Option<Date>,
}

/// Every customer who owes something in the caller's stores, or in `store`.
pub(crate) async fn owing(
    conn: &mut PgConnection,
    today: Date,
    store: Option<Uuid>,
) -> Sales<Vec<OwingRow>> {
    let sql = format!(
        "{OWING}
         SELECT o.*, c.name, c.phone FROM owing o JOIN customers c ON c.id = o.customer_id"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(today)
        .bind(due_soon(today).to())
        .bind(store)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}
