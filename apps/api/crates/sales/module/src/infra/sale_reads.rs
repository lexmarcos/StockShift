//! Reading sales (migration 0021; the fiado row and what was paid, 0024).
//! Store names from the company's directory (`inventory_store_directory()`),
//! people's names from `users` (the app role's column grant), customers from
//! `customers`.

use platform::auth::cost::CostCents;
use sqlx::PgConnection;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use crate::app::error::Sales;

#[derive(sqlx::FromRow)]
pub(crate) struct HeaderRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub status: String,
    pub sold_at: OffsetDateTime,
    pub sold_on: Date,
    pub created_by: Uuid,
    pub seller_name: String,
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    pub note: Option<String>,
    pub subtotal_cents: i64,
    pub discount_cents: i64,
    pub total_cents: i64,
    pub cancelled_by: Option<Uuid>,
    pub canceller_name: Option<String>,
    pub cancelled_at: Option<OffsetDateTime>,
    pub cancel_reason: Option<String>,
    pub unit_count: i64,
    /// The fiado row's amount and installment count, if any (0024).
    pub fiado_cents: Option<i64>,
    pub fiado_installments: Option<i16>,
    /// What customer payments settled of its installments.
    pub fiado_paid_cents: i64,
    /// The payment link it was paid through, if any (0026).
    pub payment_link_id: Option<Uuid>,
}

const HEADER: &str = "
    SELECT s.id, s.store_id, d.name AS store_name, s.status, s.sold_at, s.sold_on,
           s.created_by, seller.display_name AS seller_name, s.customer_id, c.name AS customer_name, s.note,
           s.subtotal_cents, s.discount_cents, s.total_cents, s.cancelled_by,
           canceller.display_name AS canceller_name, s.cancelled_at, s.cancel_reason,
           (SELECT count(*) FROM sale_lines l WHERE l.sale_id = s.id) AS unit_count,
           f.amount_cents AS fiado_cents, f.installment_count AS fiado_installments,
           (SELECT coalesce(sum(a.amount_cents), 0) FROM customer_payment_allocations a
            WHERE a.tenant_id = s.tenant_id AND a.sale_id = s.id)::bigint AS fiado_paid_cents,
           k.id AS payment_link_id
    FROM sales s
    JOIN inventory_store_directory() d ON d.id = s.store_id
    JOIN users seller ON seller.tenant_id = s.tenant_id AND seller.id = s.created_by
    LEFT JOIN users canceller ON canceller.tenant_id = s.tenant_id AND canceller.id = s.cancelled_by
    LEFT JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
    LEFT JOIN sale_payments f ON f.tenant_id = s.tenant_id AND f.sale_id = s.id
                             AND f.method = 'fiado'
    LEFT JOIN payment_links k ON k.tenant_id = s.tenant_id AND k.sale_id = s.id";

pub(crate) async fn header(conn: &mut PgConnection, id: Uuid) -> Sales<Option<HeaderRow>> {
    let sql = format!("{HEADER} WHERE s.id = $1");
    let row = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}

/// A listing's place: (sold_on, sold_at in µs, id) of the last row.
pub(crate) type SaleKey = (Date, i64, Uuid);

/// What a listing asks for; `after` = the last row's key.
pub(crate) struct SaleFilter {
    pub store: Option<Uuid>,
    pub customer: Option<Uuid>,
    pub status: Option<&'static str>,
    pub after: Option<SaleKey>,
    pub limit: i64,
}

/// The latest day first, then the last recorded; keyset on (sold_on,
/// sold_at, id), `sales_listing_idx` (0033).
pub(crate) async fn headers(conn: &mut PgConnection, filter: &SaleFilter) -> Sales<Vec<HeaderRow>> {
    let day = filter.after.map(|(day, _, _)| day);
    let micros = filter.after.map(|(_, micros, _)| micros);
    let id = filter.after.map(|(_, _, id)| id);
    let sql = format!(
        "{HEADER}
         WHERE ($1::uuid IS NULL OR s.store_id = $1)
           AND ($2::uuid IS NULL OR s.customer_id = $2)
           AND ($3::text IS NULL OR s.status = $3)
           AND ($4::date IS NULL
                OR (s.sold_on, s.sold_at, s.id)
                   < ($4, timestamptz 'epoch' + $5 * interval '1 microsecond', $6::uuid))
         ORDER BY s.sold_on DESC, s.sold_at DESC, s.id DESC LIMIT $7"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(filter.store)
        .bind(filter.customer)
        .bind(filter.status)
        .bind(day)
        .bind(micros)
        .bind(id)
        .bind(filter.limit)
        .fetch_all(conn)
        .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LineRow {
    pub code: String,
    pub variant_id: Uuid,
    pub lot_id: Uuid,
    pub unit_price_cents: i64,
    pub unit_cost_cents: CostCents,
    pub state: String,
}

pub(crate) async fn lines(conn: &mut PgConnection, sale: Uuid) -> Sales<Vec<LineRow>> {
    let rows = sqlx::query_as(
        "SELECT code, variant_id, lot_id, unit_price_cents, unit_cost_cents, state
         FROM sale_lines WHERE sale_id = $1 ORDER BY code",
    )
    .bind(sale)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// A payment, with the card charge (0025) or payment link (0026) it was made
/// with, if any.
#[derive(sqlx::FromRow)]
pub(crate) struct PaymentRow {
    pub method: String,
    pub amount_cents: i64,
    pub charge_id: Option<Uuid>,
    /// The charge's, like the codes: `None` without one.
    pub installments: Option<i16>,
    pub nsu: Option<Uuid>,
    pub aut: Option<String>,
    pub card_brand: Option<String>,
    pub payment_link_id: Option<Uuid>,
    /// A credit card payment's, from whichever records them (0032).
    pub card_installments: Option<i16>,
}

/// The sale's payments, in order.
pub(crate) async fn payments(conn: &mut PgConnection, sale: Uuid) -> Sales<Vec<PaymentRow>> {
    let rows = sqlx::query_as(
        "SELECT p.method, p.amount_cents, p.charge_id, c.installments, c.nsu, c.aut, c.card_brand,
                p.payment_link_id,
                CASE WHEN p.method = 'credit_card'
                     THEN coalesce(p.card_installments, c.installments, k.installments)
                END AS card_installments
         FROM sale_payments p
         LEFT JOIN card_charges c ON c.tenant_id = p.tenant_id AND c.id = p.charge_id
         LEFT JOIN payment_links k ON k.tenant_id = p.tenant_id AND k.id = p.payment_link_id
         WHERE p.sale_id = $1 ORDER BY p.position",
    )
    .bind(sale)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// (method, amount) of the cancelled sale's refunds, in order.
pub(crate) async fn refunds(conn: &mut PgConnection, sale: Uuid) -> Sales<Vec<(String, i64)>> {
    let rows = sqlx::query_as(
        "SELECT method, amount_cents FROM sale_refunds WHERE sale_id = $1 ORDER BY position",
    )
    .bind(sale)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}
