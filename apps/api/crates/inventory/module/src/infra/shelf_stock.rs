//! Units left to sell per (variant, store): in stock (0014) and on their way
//! there (0015).

use sqlx::PgConnection;
use time::Date;
use uuid::Uuid;

use crate::app::error::Inventory;
use crate::app::shelf_stock::ShelfStock;
use crate::app::views::StoreRef;

pub(crate) async fn of_pairs(
    conn: &mut PgConnection,
    wanted: &[(Uuid, Uuid)],
    today: Date,
) -> Inventory<Vec<ShelfStock>> {
    let (variants, stores): (Vec<Uuid>, Vec<Uuid>) = wanted.iter().copied().unzip();
    let rows: Vec<(Uuid, Uuid, String, i64, i64)> = sqlx::query_as(
        "SELECT w.variant_id, s.id, s.name,
                (SELECT count(*) FROM units u JOIN lots l ON l.id = u.lot_id
                 WHERE u.store_id = s.id AND u.variant_id = w.variant_id AND u.status = 'in_stock'
                   AND (l.expires_on IS NULL OR l.expires_on >= $3)),
                (SELECT count(*) FROM units u JOIN transfers t ON t.id = u.transfer_id
                 WHERE t.to_store_id = s.id AND u.variant_id = w.variant_id
                   AND u.status = 'in_transit')
         FROM unnest($1::uuid[], $2::uuid[]) AS w(variant_id, store_id)
         JOIN stores s ON s.id = w.store_id AND NOT s.archived",
    )
    .bind(&variants)
    .bind(&stores)
    .bind(today)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(variant_id, id, name, available, incoming)| ShelfStock {
            variant_id,
            store: StoreRef { id, name },
            available,
            incoming,
        })
        .collect())
}
