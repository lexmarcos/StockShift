//! Reading sales: one with its lines, payments and cancellation, or a page
//! of summaries. Variant names come from the catalog and lots from the
//! inventory, inside the same transaction; costs through `CostSight`.

use std::collections::HashMap;

use catalog::{UserRef, VariantFacts};
use inventory::{Lot, StoreRef};
use platform::auth::cost::{CostCents, CostSight};
use platform::cursor;
use platform::db::{DbError, TenantTx};
use sales_domain::{PaymentMethod, SaleStatus, profit_cents};
use time::OffsetDateTime;
use uuid::Uuid;

use super::charge_views::PaymentCharge;
use super::customer_views::CustomerRef;
use super::error::{Sales, SalesError};
use super::fiado_read::{fiado_summary, sale_fiado};
use super::payment_link_views::PaymentLinkRef;
use super::views::{
    Cancellation, PaymentMethodView, PaymentView, Sale, SaleLine, SalePage, SalePaymentView,
    SaleStatusView, SaleSummary,
};
use super::{PAGE_SIZE, ReadProof, SalesDeps, begin};
use crate::infra::sale_reads::{self, HeaderRow, LineRow, PaymentRow, SaleFilter};

pub(crate) async fn show_sale(deps: &SalesDeps, proof: &ReadProof, id: Uuid) -> Sales<Sale> {
    let mut tx = begin(deps, proof.context()).await?;
    let sale = sale_view(&mut tx, id, deps.clock.now()).await?;
    tx.commit().await?;
    Ok(sale)
}

/// The sale as the transaction's user sees it (costs only with costs.view;
/// installments' state on the date of `at`).
pub(crate) async fn sale_view(tx: &mut TenantTx, id: Uuid, at: OffsetDateTime) -> Sales<Sale> {
    let header = sale_reads::header(tx.conn(), id)
        .await?
        .ok_or_else(|| SalesError::not_found("sale", id))?;
    let fiado = sale_fiado(tx, (id, header.fiado_cents), at).await?;
    let rows = sale_reads::lines(tx.conn(), id).await?;
    let payments = payment_views(sale_reads::payments(tx.conn(), id).await?)?;
    let refunds = refund_views(sale_reads::refunds(tx.conn(), id).await?)?;
    let sight = CostSight::of(tx.auth());
    let (cost, lines) = line_views(tx, rows, sight).await?;
    let total = money(header.total_cents)?;
    let (head, rest) = summary(header)?;
    Ok(Sale {
        id: head.id,
        store: head.store,
        status: head.status,
        sold_at: head.sold_at,
        sold_on: head.sold_on,
        seller: head.seller,
        customer: head.customer,
        lines,
        subtotal_cents: rest.subtotal_cents,
        discount_cents: rest.discount_cents,
        total_cents: total.cents(),
        payments,
        cost_cents: sight.show(cost),
        profit_cents: sight.show(cost.derive(|cost| profit_cents(total, cost))),
        cancellation: cancellation(&rest, refunds),
        note: rest.note,
        fiado,
    })
}

/// The lines in code order, and their total cost.
async fn line_views(
    tx: &mut TenantTx,
    rows: Vec<LineRow>,
    sight: CostSight,
) -> Sales<(CostCents, Vec<SaleLine>)> {
    let variant_ids: Vec<Uuid> = rows.iter().map(|row| row.variant_id).collect();
    let lot_ids: Vec<Uuid> = rows.iter().map(|row| row.lot_id).collect();
    let variants: HashMap<Uuid, VariantFacts> = catalog::variant_facts(tx, &variant_ids)
        .await?
        .into_iter()
        .map(|facts| (facts.reference.id, facts))
        .collect();
    let lots = inventory::lots(tx, &lot_ids).await?;
    let cost = rows.iter().map(|row| row.unit_cost_cents).sum();
    let lines = rows
        .into_iter()
        .map(|row| line_view(row, &variants, &lots, sight))
        .collect::<Sales<_>>()?;
    Ok((cost, lines))
}

fn line_view(
    row: LineRow,
    variants: &HashMap<Uuid, VariantFacts>,
    lots: &HashMap<Uuid, Lot>,
    sight: CostSight,
) -> Sales<SaleLine> {
    // Lines reference variants and lots by foreign key: a missing one means
    // the catalog or the inventory hid a row a sale points to.
    let variant = variants
        .get(&row.variant_id)
        .ok_or_else(|| SalesError::not_found("variant", row.variant_id))?;
    let lot = lots
        .get(&row.lot_id)
        .ok_or_else(|| SalesError::not_found("lot", row.lot_id))?;
    Ok(SaleLine {
        code: row.code,
        variant: variant.reference.clone(),
        lot: lot.clone(),
        unit_price_cents: row.unit_price_cents,
        unit_cost_cents: sight.show(row.unit_cost_cents),
        returned: row.state == "returned",
    })
}

/// The parts of a header beyond the summary.
struct HeaderRest {
    note: Option<String>,
    subtotal_cents: i64,
    discount_cents: i64,
    cancelled: Option<(UserRef, time::OffsetDateTime)>,
    reason: Option<String>,
}

fn summary(row: HeaderRow) -> Sales<(SaleSummary, HeaderRest)> {
    let fiado = fiado_summary(&row);
    let status =
        SaleStatus::parse(&row.status).ok_or_else(|| corrupt("sale status", &row.status))?;
    let cancelled = match (row.cancelled_by, row.canceller_name, row.cancelled_at) {
        (Some(id), Some(display_name), Some(at)) => Some((UserRef { id, display_name }, at)),
        _ => None,
    };
    let rest = HeaderRest {
        note: row.note,
        subtotal_cents: row.subtotal_cents,
        discount_cents: row.discount_cents,
        cancelled,
        reason: row.cancel_reason,
    };
    let customer = row
        .customer_id
        .zip(row.customer_name)
        .map(|(id, name)| CustomerRef { id, name });
    let summary = SaleSummary {
        id: row.id,
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        status: SaleStatusView::from(status),
        sold_at: row.sold_at,
        sold_on: row.sold_on,
        seller: UserRef {
            id: row.created_by,
            display_name: row.seller_name,
        },
        customer,
        unit_count: row.unit_count,
        total_cents: row.total_cents,
        fiado,
        payment_link: row.payment_link_id.map(|id| PaymentLinkRef { id }),
    };
    Ok((summary, rest))
}

fn cancellation(rest: &HeaderRest, refunds: Vec<PaymentView>) -> Option<Cancellation> {
    let (by, at) = rest.cancelled.clone()?;
    Some(Cancellation {
        by,
        at,
        reason: rest.reason.clone(),
        refunds,
    })
}

fn payment_views(rows: Vec<PaymentRow>) -> Sales<Vec<SalePaymentView>> {
    rows.into_iter()
        .map(|row| {
            let charge = row
                .charge_id
                .zip(row.installments)
                .map(|(id, installments)| PaymentCharge {
                    id,
                    installments,
                    nsu: row.nsu,
                    aut: row.aut,
                    card_brand: row.card_brand,
                });
            Ok(SalePaymentView {
                method: method_view(&row.method)?,
                amount_cents: row.amount_cents,
                charge,
                payment_link: row.payment_link_id.map(|id| PaymentLinkRef { id }),
                card_installments: row.card_installments,
            })
        })
        .collect()
}

fn refund_views(rows: Vec<(String, i64)>) -> Sales<Vec<PaymentView>> {
    rows.into_iter()
        .map(|(method, amount_cents)| {
            Ok(PaymentView {
                method: method_view(&method)?,
                amount_cents,
            })
        })
        .collect()
}

fn method_view(method: &str) -> Sales<PaymentMethodView> {
    let method = PaymentMethod::parse(method).ok_or_else(|| corrupt("payment method", method))?;
    Ok(method.into())
}

fn money(cents: i64) -> Sales<kernel::Money> {
    kernel::Money::from_cents(cents).map_err(|_| corrupt("total", &cents.to_string()))
}

/// A stored value outside its CHECK: the database and this code disagree.
pub(crate) fn corrupt(what: &str, value: &str) -> SalesError {
    SalesError::Db(DbError::Corrupt(format!(
        "unknown {what} {value:?} in the database"
    )))
}

/// Filters of a listing.
pub(crate) struct SaleQuery<'a> {
    pub store: Option<Uuid>,
    pub customer: Option<Uuid>,
    pub status: Option<SaleStatus>,
    pub cursor: Option<&'a str>,
}

/// One page of the caller's stores' sales, the latest day first. A store the
/// caller can't access lists nothing (the store policy hides its sales).
pub(crate) async fn list_sales(
    deps: &SalesDeps,
    proof: &ReadProof,
    query: SaleQuery<'_>,
) -> Sales<SalePage> {
    let filter = SaleFilter {
        store: query.store,
        customer: query.customer,
        status: query.status.map(SaleStatus::as_str),
        after: cursor::decode(query.cursor)?,
        limit: i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX),
    };
    let mut tx = begin(deps, proof.context()).await?;
    let rows = sale_reads::headers(tx.conn(), &filter).await?;
    tx.commit().await?;
    let summaries = rows
        .into_iter()
        .map(|row| summary(row).map(|(summary, _)| summary))
        .collect::<Sales<Vec<_>>>()?;
    let (items, next_cursor) = cursor::page(summaries, PAGE_SIZE, |s: &SaleSummary| {
        (s.sold_on, micros(s.sold_at), s.id)
    });
    Ok(SalePage { items, next_cursor })
}

pub(crate) fn micros(at: time::OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000).unwrap_or(i64::MAX)
}
