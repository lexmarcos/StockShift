//! sqlx repositories, always inside a TenantTx (RLS: own company only).
//! Crate-private: other modules never reach the catalog's tables. The
//! storage and reader adapters are public only so the server can build them.

pub(crate) mod barcodes;
pub(crate) mod brands;
pub(crate) mod categories;
pub mod local_storage;
pub mod openai_reader;
pub(crate) mod openai_request;
pub(crate) mod photo_readings;
pub(crate) mod photos;
pub(crate) mod products;
pub mod r2_storage;
pub(crate) mod refs;
pub(crate) mod search;
pub(crate) mod tags;
pub(crate) mod variants;

use sqlx::PgConnection;
use uuid::Uuid;

use crate::app::error::{Catalog, is_restrict};

/// Outcome of deleting a brand, category or tag.
pub(crate) enum Deletion {
    Deleted,
    Missing,
    /// A RESTRICT foreign key refused it: still used.
    InUse,
}

/// Runs `sql` (a `DELETE … WHERE id = $1`) and reports which case happened.
pub(crate) async fn delete_unused(
    conn: &mut PgConnection,
    sql: &'static str,
    id: Uuid,
) -> Catalog<Deletion> {
    match sqlx::query(sql).bind(id).execute(conn).await {
        Ok(done) if done.rows_affected() == 1 => Ok(Deletion::Deleted),
        Ok(_) => Ok(Deletion::Missing),
        Err(error) if is_restrict(&error) => Ok(Deletion::InUse),
        Err(error) => Err(error.into()),
    }
}

/// Whether `id` is a visible row of `table_sql` (`SELECT EXISTS (… WHERE id = $1)`).
pub(crate) async fn exists(conn: &mut PgConnection, sql: &'static str, id: Uuid) -> Catalog<bool> {
    let (found,): (bool,) = sqlx::query_as(sql).bind(id).fetch_one(conn).await?;
    Ok(found)
}
