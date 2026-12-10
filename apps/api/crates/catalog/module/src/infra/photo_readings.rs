//! photo_readings (migration 0018): the per-company reading limit, and the
//! company's names the model may pick from.

use std::time::Duration;

use platform::db::DbError;
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use super::{brands, categories, tags};
use crate::app::error::Catalog;

/// Records a reading of the current company unless `limit` happened in the
/// last `window`; `false` = refused and not recorded.
pub(crate) async fn claim(conn: &mut PgConnection, window: Duration, limit: i32) -> Catalog<bool> {
    let (claimed,): (bool,) =
        sqlx::query_as("SELECT catalog_claim_photo_reading(now() - make_interval(secs => $1), $2)")
            .bind(window.as_secs_f64())
            .bind(limit)
            .fetch_one(conn)
            .await?;
    Ok(claimed)
}

/// Every company's readings older than `before`, deleted; returns how many.
pub(crate) async fn prune(conn: &mut PgConnection, before: OffsetDateTime) -> Result<i64, DbError> {
    let (deleted,): (i64,) = sqlx::query_as("SELECT catalog_prune_photo_readings($1)")
        .bind(before)
        .fetch_one(conn)
        .await?;
    Ok(deleted)
}

/// The company's brands, categories and tags, `(id, name)`; categories as
/// "Parent > Child" paths.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct CompanyNames {
    pub brands: Vec<(Uuid, String)>,
    pub categories: Vec<(Uuid, String)>,
    pub tags: Vec<(Uuid, String)>,
}

pub(crate) async fn company_names(conn: &mut PgConnection) -> Catalog<CompanyNames> {
    let brands = brands::fetch(conn, None).await?;
    let rows = categories::fetch_all(conn).await?;
    let tags = tags::fetch_all(conn).await?;
    Ok(CompanyNames {
        brands: brands.into_iter().map(|b| (b.id, b.name)).collect(),
        categories: category_paths(&rows),
        tags: tags.into_iter().map(|t| (t.id, t.name)).collect(),
    })
}

/// "Perfumes" for a top-level category, "Perfumes > Masculino" for its
/// subcategory, in the rows' order.
fn category_paths(rows: &[categories::CategoryRow]) -> Vec<(Uuid, String)> {
    let name_of = |id: Uuid| {
        rows.iter()
            .find(|row| row.0 == id)
            .map(|row| row.1.as_str())
    };
    rows.iter()
        .map(|(id, name, parent, _)| match parent.and_then(name_of) {
            Some(parent) => (*id, format!("{parent} > {name}")),
            None => (*id, name.clone()),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subcategories_are_named_with_their_parent() {
        let (perfumes, men) = (Uuid::now_v7(), Uuid::now_v7());
        let rows = vec![
            (men, "Masculino".to_owned(), Some(perfumes), 0),
            (perfumes, "Perfumes".to_owned(), None, 0),
        ];
        assert_eq!(
            category_paths(&rows),
            [
                (men, "Perfumes > Masculino".to_owned()),
                (perfumes, "Perfumes".to_owned())
            ]
        );
    }
}
