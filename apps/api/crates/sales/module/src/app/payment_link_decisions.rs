//! What the seller says of a payment link: paid, given up, refunded. The
//! database decides what each does (migrations 0026–0027, SSLNK → 409); a
//! confirmation never fails because the sale can't be made: the money is in,
//! so the link turns `paid` with why, and she sells it later or refunds it.
//! Repeating a decision changes nothing and returns the link as it is.

use platform::db::TenantTx;
use sales_domain::parse_link_method;
use time::OffsetDateTime;
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::payment_link_read::{LINK, link_view};
use super::payment_link_views::PaymentLink;
use super::{CreateProof, SalesDeps, begin};
use crate::infra::payment_links as links;

/// She checked InfinitePay's app: it was paid, by `method`.
pub(crate) async fn confirm_link(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
    method: &str,
) -> Sales<PaymentLink> {
    let method = parse_link_method(method)?;
    let now = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    if !links::settle(tx.conn(), id, method, now).await? {
        return Err(SalesError::not_found(LINK, id));
    }
    finish(tx, id, now).await
}

/// Tries the sale of a paid link again.
pub(crate) async fn sell_link(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
) -> Sales<PaymentLink> {
    let now = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    if !links::sell(tx.conn(), id, now).await? {
        return Err(SalesError::not_found(LINK, id));
    }
    finish(tx, id, now).await
}

/// Frees its units. InfinitePay can't cancel a link: the customer may still
/// pay it until the deadline, and it then turns `paid`.
pub(crate) async fn give_up_link(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
) -> Sales<PaymentLink> {
    let now = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    links::give_up(tx.conn(), id, now).await?;
    finish(tx, id, now).await
}

/// The money was given back in InfinitePay's app (this only records it).
pub(crate) async fn refund_link(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
) -> Sales<PaymentLink> {
    let now = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    links::refund(tx.conn(), id, now).await?;
    finish(tx, id, now).await
}

async fn finish(mut tx: TenantTx, id: Uuid, now: OffsetDateTime) -> Sales<PaymentLink> {
    let link = link_view(&mut tx, id, now).await?;
    tx.commit().await?;
    Ok(link)
}
