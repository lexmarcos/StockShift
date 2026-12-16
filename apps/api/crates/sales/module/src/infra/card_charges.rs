//! card_charges (migration 0025): creating, reading and deciding them, and
//! locking the ones a sale is paid with. The return codes are only read
//! here: `charge_returns` writes them, through the database's function.

use kernel::TenantId;
use sales_domain::{ChargeStatus, ChargeTerms, ORDER_REF_ENTROPY_BYTES, OrderRef};
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::{Sales, SalesError};

/// A fresh reference from the OS RNG: unguessable, since whoever knows one
/// can fill its charge's codes. Payment links are named the same way. 95 bits
/// never collide; if they did, the table's unique key fails the insert.
pub(crate) fn fresh_order_ref() -> Sales<OrderRef> {
    let mut bytes = [0u8; ORDER_REF_ENTROPY_BYTES];
    getrandom::fill(&mut bytes).map_err(|error| SalesError::Entropy(error.to_string()))?;
    Ok(OrderRef::from_entropy(bytes))
}

/// A charge as inserted.
pub(crate) struct NewChargeRow {
    pub id: Uuid,
    pub store: Uuid,
    pub key: Uuid,
    pub order_ref: OrderRef,
    pub terms: ChargeTerms,
    pub created_at: OffsetDateTime,
}

/// Inserts the charge unless its idempotency key is taken (then `false`).
pub(crate) async fn insert(
    conn: &mut PgConnection,
    tenant: TenantId,
    charge: &NewChargeRow,
) -> Sales<bool> {
    let done = sqlx::query(
        "INSERT INTO card_charges (id, tenant_id, store_id, idempotency_key, order_ref, method,
                                   amount_cents, installments, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT ON CONSTRAINT card_charges_idempotency_key DO NOTHING",
    )
    .bind(charge.id)
    .bind(tenant.as_uuid())
    .bind(charge.store)
    .bind(charge.key)
    .bind(charge.order_ref.as_str())
    .bind(charge.terms.method().as_str())
    .bind(charge.terms.amount().cents())
    .bind(i16::from(charge.terms.installments()))
    .bind(charge.created_at)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// No `Debug`: the reference and the codes stay out of logs.
#[derive(sqlx::FromRow)]
pub(crate) struct ChargeRow {
    pub id: Uuid,
    pub order_ref: String,
    pub store_id: Uuid,
    pub method: String,
    pub amount_cents: i64,
    pub installments: i16,
    pub status: String,
    pub created_at: OffsetDateTime,
    pub nsu: Option<Uuid>,
    pub aut: Option<String>,
    pub card_brand: Option<String>,
    pub returned_at: Option<OffsetDateTime>,
    /// The sale it paid: in the same store, so as visible as the charge.
    pub sale_id: Option<Uuid>,
}

const CHARGES: &str = "
    SELECT c.id, c.order_ref, c.store_id, c.method, c.amount_cents, c.installments, c.status,
           c.created_at, c.nsu, c.aut, c.card_brand, c.returned_at, p.sale_id
    FROM card_charges c
    LEFT JOIN sale_payments p ON p.tenant_id = c.tenant_id AND p.charge_id = c.id";

pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Sales<Option<ChargeRow>> {
    let sql = format!("{CHARGES} WHERE c.idempotency_key = $1");
    let row = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(key)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}

/// The visible charges among `ids`.
pub(crate) async fn by_ids(conn: &mut PgConnection, ids: &[Uuid]) -> Sales<Vec<ChargeRow>> {
    let sql = format!("{CHARGES} WHERE c.id = ANY($1)");
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(ids)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

/// Locks the visible charges among `ids` in id order, so two sales paid
/// with the same ones queue instead of deadlocking. Read them in a later
/// statement: it sees what committed while this one waited.
pub(crate) async fn lock(conn: &mut PgConnection, ids: &[Uuid]) -> Sales<()> {
    sqlx::query("SELECT 1 FROM card_charges WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE")
        .bind(ids)
        .execute(conn)
        .await?;
    Ok(())
}

/// `false` when the charge isn't visible; a change it can't make → SSCHG.
/// The status it already has changes nothing (the guard stamps nothing).
pub(crate) async fn set_status(
    conn: &mut PgConnection,
    id: Uuid,
    status: ChargeStatus,
) -> Sales<bool> {
    let done = sqlx::query("UPDATE card_charges SET status = $2 WHERE id = $1")
        .bind(id)
        .bind(status.as_str())
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}

/// What a listing asks for; `after` = (created_at in µs, id) of the last row.
pub(crate) struct UnusedFilter {
    pub store: Uuid,
    pub after: Option<(i64, Uuid)>,
    pub limit: i64,
}

/// A store's charges no sale was paid with that may hold money: approved,
/// or still open. Newest first.
pub(crate) async fn unused(
    conn: &mut PgConnection,
    filter: &UnusedFilter,
) -> Sales<Vec<ChargeRow>> {
    let (micros, id) = filter.after.unzip();
    let sql = format!(
        "{CHARGES}
         WHERE c.store_id = $1 AND c.status IN ('open', 'approved') AND p.charge_id IS NULL
           AND ($2::bigint IS NULL
                OR (c.created_at, c.id) < (timestamptz 'epoch' + $2 * interval '1 microsecond', $3::uuid))
         ORDER BY c.created_at DESC, c.id DESC LIMIT $4"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(filter.store)
        .bind(micros)
        .bind(id)
        .bind(filter.limit)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}
