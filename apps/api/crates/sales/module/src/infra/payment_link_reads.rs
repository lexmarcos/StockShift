//! Reading payment_links and their units (migration 0026). Store names from
//! the company's directory, people's from `users`, like `sale_reads`.

use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::Sales;

/// No `Debug`: the reference and the address stay out of logs.
#[derive(sqlx::FromRow)]
pub(crate) struct LinkRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub store_name: String,
    pub order_ref: String,
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    pub description: String,
    pub unit_count: i16,
    pub subtotal_cents: i64,
    pub discount_cents: i64,
    pub total_cents: i64,
    pub note: Option<String>,
    pub url: Option<String>,
    pub status: String,
    pub created_at: OffsetDateTime,
    pub created_by: Uuid,
    pub author_name: String,
    pub expires_at: OffsetDateTime,
    pub decided_at: Option<OffsetDateTime>,
    pub decided_by: Option<Uuid>,
    pub decider_name: Option<String>,
    pub refunded_at: Option<OffsetDateTime>,
    pub sale_id: Option<Uuid>,
    pub method: Option<String>,
    pub confirmed_by: Option<String>,
    pub paid_cents: Option<i64>,
    pub installments: Option<i16>,
    pub receipt_url: Option<String>,
    pub unsold_reason: Option<String>,
    pub unsold_detail: Option<String>,
}

const LINKS: &str = "
    SELECT l.id, l.store_id, d.name AS store_name, l.order_ref, l.customer_id,
           c.name AS customer_name, l.description, l.unit_count, l.subtotal_cents, l.discount_cents,
           l.total_cents, l.note, l.url, l.status, l.created_at, l.created_by,
           author.display_name AS author_name, l.expires_at, l.decided_at, l.decided_by,
           decider.display_name AS decider_name, l.refunded_at, l.sale_id, l.method, l.confirmed_by,
           l.paid_cents, l.installments, l.receipt_url, l.unsold_reason, l.unsold_detail
    FROM payment_links l
    JOIN inventory_store_directory() d ON d.id = l.store_id
    JOIN users author ON author.tenant_id = l.tenant_id AND author.id = l.created_by
    LEFT JOIN users decider ON decider.tenant_id = l.tenant_id AND decider.id = l.decided_by
    LEFT JOIN customers c ON c.tenant_id = l.tenant_id AND c.id = l.customer_id";

pub(crate) async fn by_id(conn: &mut PgConnection, id: Uuid) -> Sales<Option<LinkRow>> {
    let sql = format!("{LINKS} WHERE l.id = $1");
    let row = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}

pub(crate) async fn by_key(conn: &mut PgConnection, key: Uuid) -> Sales<Option<LinkRow>> {
    let sql = format!("{LINKS} WHERE l.idempotency_key = $1");
    let row = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(key)
        .fetch_optional(conn)
        .await?;
    Ok(row)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LinkUnitRow {
    pub code: String,
    pub variant_id: Uuid,
    pub unit_price_cents: i64,
}

/// In code order.
pub(crate) async fn units(conn: &mut PgConnection, link: Uuid) -> Sales<Vec<LinkUnitRow>> {
    let rows = sqlx::query_as(
        "SELECT code, variant_id, unit_price_cents FROM payment_link_units
         WHERE link_id = $1 ORDER BY code",
    )
    .bind(link)
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

/// What a listing asks for; `after` = (created_at in µs, id) of the last row.
pub(crate) struct LinkFilter {
    pub store: Uuid,
    /// Those given up, instead of those that still ask for something.
    pub given_up: bool,
    pub after: Option<(i64, Uuid)>,
    pub limit: i64,
}

/// A store's links that still ask for something: waiting (expired or not),
/// or paid without a sale; or those given up. Newest first.
pub(crate) async fn page(conn: &mut PgConnection, filter: &LinkFilter) -> Sales<Vec<LinkRow>> {
    let (micros, id) = filter.after.unzip();
    // Literals, so that each matches its partial index.
    let statuses = match filter.given_up {
        true => "l.status = 'cancelled'",
        false => "l.status IN ('waiting', 'paid')",
    };
    let sql = format!(
        "{LINKS}
         WHERE l.store_id = $1 AND {statuses}
           AND ($2::bigint IS NULL
                OR (l.created_at, l.id) < (timestamptz 'epoch' + $2 * interval '1 microsecond', $3::uuid))
         ORDER BY l.created_at DESC, l.id DESC LIMIT $4"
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
