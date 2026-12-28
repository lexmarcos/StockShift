//! Old debts, their lines and their void (migration 0036). What payments
//! settled of them is written by the database's trigger, never here.

use kernel::TenantId;
use sales_domain::{OldDebt, OldDebtLine};
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::{Sales, SalesError};

/// The customer's lock (0024): recording takes it first, so a repeat of a
/// request still in flight waits for it and then finds its key.
pub(crate) async fn lock_customer(conn: &mut PgConnection, customer: Uuid) -> Sales<()> {
    sqlx::query("SELECT sales_lock_customer($1)")
        .bind(customer)
        .execute(conn)
        .await?;
    Ok(())
}

/// The visible old debt recorded with `key`.
pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Sales<Option<Uuid>> {
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM old_debts WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(conn)
            .await?;
    Ok(row.map(|(id,)| id))
}

/// An old debt as inserted.
pub(crate) struct OldDebtHeader<'a> {
    pub id: Uuid,
    pub store: Uuid,
    pub customer: Uuid,
    pub key: Uuid,
    pub card: &'a OldDebt,
    pub recorded_at: OffsetDateTime,
}

/// Inserts it unless its key is taken (then `false`); a live old debt of
/// the customer in the store is a 409 naming them.
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    debt: &OldDebtHeader<'_>,
) -> Sales<bool> {
    let card = debt.card;
    let done = sqlx::query(
        "INSERT INTO old_debts (id, tenant_id, store_id, customer_id, idempotency_key,
                                opening_cents, amount_cents, line_count, as_of, due_on, note,
                                recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT ON CONSTRAINT old_debts_idempotency_key DO NOTHING",
    )
    .bind(debt.id)
    .bind(tenant.as_uuid())
    .bind(debt.store)
    .bind(debt.customer)
    .bind(debt.key)
    .bind(card.opening().cents())
    .bind(card.amount().cents())
    .bind(i16::try_from(card.lines().len()).unwrap_or(i16::MAX))
    .bind(card.as_of())
    .bind(card.due_on())
    .bind(card.note())
    .bind(debt.recorded_at)
    .execute(conn)
    .await
    .map_err(|error| SalesError::old_debt_taken(error, debt.customer))?;
    Ok(done.rows_affected() == 1)
}

/// The card's lines, in its order.
pub(crate) async fn insert_lines(
    conn: &mut PgConnection,
    tenant: TenantId,
    (debt, store): (Uuid, Uuid),
    lines: &[OldDebtLine],
) -> Sales<()> {
    let kinds: Vec<&str> = lines.iter().map(|line| line.kind.as_str()).collect();
    let amounts: Vec<i64> = lines.iter().map(|line| line.amount.cents()).collect();
    let days: Vec<Option<Date>> = lines.iter().map(|line| line.happened_on).collect();
    let descriptions: Vec<Option<&str>> = lines
        .iter()
        .map(|line| line.description.as_ref().map(|text| text.as_str()))
        .collect();
    sqlx::query(
        "INSERT INTO old_debt_lines (tenant_id, old_debt_id, store_id, position, kind,
                                     amount_cents, happened_on, description)
         SELECT $1, $2, $3, n - 1, kind, amount, happened_on, description
         FROM unnest($4::text[], $5::bigint[], $6::date[], $7::text[]) WITH ORDINALITY
              AS line (kind, amount, happened_on, description, n)",
    )
    .bind(tenant.as_uuid())
    .bind(debt)
    .bind(store)
    .bind(kinds)
    .bind(amounts)
    .bind(days)
    .bind(descriptions)
    .execute(conn)
    .await?;
    Ok(())
}

/// Voids the customer's old debt (the guard refuses a second time, or one
/// with something settled); `false` when the caller can't see it.
pub(crate) async fn void(
    conn: &mut PgConnection,
    (customer, debt): (Uuid, Uuid),
    (at, reason): (OffsetDateTime, Option<&str>),
) -> Sales<bool> {
    let done = sqlx::query(
        "UPDATE old_debts SET voided_at = $3, void_reason = $4 WHERE id = $1 AND customer_id = $2",
    )
    .bind(debt)
    .bind(customer)
    .bind(at)
    .bind(reason)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

#[derive(sqlx::FromRow)]
pub(crate) struct OldDebtRow {
    pub id: Uuid,
    pub customer_id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub opening_cents: i64,
    pub amount_cents: i64,
    pub paid_cents: i64,
    pub as_of: Date,
    pub due_on: Option<Date>,
    pub note: Option<String>,
    pub recorded_at: OffsetDateTime,
    pub created_by: Uuid,
    pub author_name: String,
    pub voided_at: Option<OffsetDateTime>,
    pub voided_by: Option<Uuid>,
    pub voider_name: Option<String>,
    pub void_reason: Option<String>,
}

/// Visible old debts: one (`by_customer` false) or a customer's, void ones
/// too, in the order payments settle them.
pub(crate) async fn old_debts(
    conn: &mut PgConnection,
    id: Uuid,
    by_customer: bool,
) -> Sales<Vec<OldDebtRow>> {
    let column = if by_customer { "customer_id" } else { "id" };
    let sql = format!(
        "SELECT o.id, o.customer_id, o.store_id, d.name AS store_name, o.opening_cents,
                o.amount_cents,
                coalesce((SELECT sum(a.amount_cents) FROM old_debt_allocations a
                          WHERE a.tenant_id = o.tenant_id AND a.old_debt_id = o.id), 0)::bigint
                  AS paid_cents,
                o.as_of, o.due_on, o.note, o.recorded_at, o.created_by,
                author.display_name AS author_name, o.voided_at, o.voided_by,
                voider.display_name AS voider_name, o.void_reason
         FROM old_debts o
         JOIN inventory_store_directory() d ON d.id = o.store_id
         JOIN users author ON author.tenant_id = o.tenant_id AND author.id = o.created_by
         LEFT JOIN users voider ON voider.tenant_id = o.tenant_id AND voider.id = o.voided_by
         WHERE o.{column} = $1 ORDER BY o.as_of, o.id"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct OldDebtLineRow {
    pub old_debt_id: Uuid,
    pub kind: String,
    pub amount_cents: i64,
    pub happened_on: Option<Date>,
    pub description: Option<String>,
}

/// The lines of these old debts, each card's in its order.
pub(crate) async fn lines(conn: &mut PgConnection, debts: &[Uuid]) -> Sales<Vec<OldDebtLineRow>> {
    let rows = sqlx::query_as(
        "SELECT old_debt_id, kind, amount_cents, happened_on, description
         FROM old_debt_lines WHERE old_debt_id = ANY($1) ORDER BY old_debt_id, position",
    )
    .bind(debts)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct OldDebtAllocationRow {
    pub customer_payment_id: Uuid,
    pub old_debt_id: Uuid,
    pub as_of: Date,
    pub amount_cents: i64,
}

/// What these payments settled of visible old debts, in settling order.
pub(crate) async fn allocations(
    conn: &mut PgConnection,
    payments: &[Uuid],
) -> Sales<Vec<OldDebtAllocationRow>> {
    let rows = sqlx::query_as(
        "SELECT a.customer_payment_id, a.old_debt_id, o.as_of, a.amount_cents
         FROM old_debt_allocations a
         JOIN old_debts o ON o.tenant_id = a.tenant_id AND o.id = a.old_debt_id
         WHERE a.customer_payment_id = ANY($1) ORDER BY o.as_of, o.id",
    )
    .bind(payments)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
