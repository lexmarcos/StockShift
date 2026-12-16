//! The public return's two database functions and their pruning (migration
//! 0025). Always called in a `NoTenantTx`: the app role with no company,
//! which reaches a charge only through `sales_record_charge_return`.

use std::net::IpAddr;
use std::time::Duration;

use platform::db::DbError;
use sales_domain::{OrderRef, ReturnCodes};
use sqlx::PgConnection;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::app::error::Sales;

/// Records a return from `ip` unless `limit` happened in the last
/// `window`; `false` = refused and not recorded.
pub(crate) async fn claim(
    conn: &mut PgConnection,
    ip: IpAddr,
    (window, limit): (Duration, i32),
) -> Sales<bool> {
    let (claimed,): (bool,) = sqlx::query_as(
        "SELECT sales_claim_charge_return($1::inet, now() - make_interval(secs => $2), $3)",
    )
    .bind(ip.to_string())
    .bind(window.as_secs_f64())
    .bind(limit)
    .fetch_one(conn)
    .await?;
    Ok(claimed)
}

/// Fills the codes of the charge with this reference, if it can; says
/// nothing about whether it did.
pub(crate) async fn record(
    conn: &mut PgConnection,
    order_ref: &OrderRef,
    (nsu, codes): (Uuid, &ReturnCodes),
    at: OffsetDateTime,
) -> Sales<()> {
    sqlx::query("SELECT sales_record_charge_return($1, $2, $3, $4, $5)")
        .bind(order_ref.as_str())
        .bind(nsu)
        .bind(codes.aut())
        .bind(codes.card_brand())
        .bind(at)
        .execute(conn)
        .await?;
    Ok(())
}

/// Recorded returns older than `before`, deleted; returns how many.
pub(crate) async fn prune(conn: &mut PgConnection, before: OffsetDateTime) -> Result<i64, DbError> {
    let (deleted,): (i64,) = sqlx::query_as("SELECT sales_prune_charge_returns($1)")
        .bind(before)
        .fetch_one(conn)
        .await?;
    Ok(deleted)
}
