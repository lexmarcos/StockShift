//! Which day an instant is: the database's rule, so expiry (0014), business
//! dates (0033) and reports agree with the triggers.

use sqlx::PgConnection;
use time::{Date, OffsetDateTime};

/// The calendar date of `at` in the company's timezone (America/Fortaleza).
///
/// ```ignore
/// let today = inventory::local_date(tx.conn(), clock.now()).await?;
/// ```
pub async fn local_date(conn: &mut PgConnection, at: OffsetDateTime) -> Result<Date, sqlx::Error> {
    let (date,): (Date,) = sqlx::query_as("SELECT inventory_local_date($1)")
        .bind(at)
        .fetch_one(conn)
        .await?;
    Ok(date)
}
