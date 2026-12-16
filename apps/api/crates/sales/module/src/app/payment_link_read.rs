//! Reading payment links: one with its units, or a page of the ones that
//! still ask for something. Whether a link expired and still reserves its
//! units is computed here, on the injected clock's instant.

use std::collections::HashMap;

use catalog::{UserRef, VariantRef};
use inventory::StoreRef;
use platform::cursor;
use platform::db::TenantTx;
use sales_domain::{HOLD_MARGIN, PaymentLinkStatus, PaymentMethod};
use time::OffsetDateTime;
use uuid::Uuid;

use super::customer_views::CustomerRef;
use super::error::{Sales, SalesError};
use super::payment_link_views::{
    LinkConfirmer, LinkPayment, PaymentLink, PaymentLinkLine, PaymentLinkPage, PaymentLinkSummary,
    Unsold, UnsoldReason,
};
use super::sale_read::{corrupt, micros};
use super::{CreateProof, PAGE_SIZE, SalesDeps, begin};
use crate::infra::payment_link_reads::{self as reads, LinkFilter, LinkRow, LinkUnitRow};

/// What a 404 calls it.
pub(crate) const LINK: &str = "payment link";

pub(crate) async fn show_link(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
) -> Sales<PaymentLink> {
    let mut tx = begin(deps, proof.context()).await?;
    let link = link_view(&mut tx, id, deps.clock.now()).await?;
    tx.commit().await?;
    Ok(link)
}

/// One page of a store's links that are waiting (expired ones too) or paid
/// without a sale; or, with `given_up`, of those given up: the customer may
/// still have paid one. A store the caller can't access lists nothing.
pub(crate) async fn list_links(
    deps: &SalesDeps,
    proof: &CreateProof,
    (store, given_up, after): (Uuid, bool, Option<&str>),
) -> Sales<PaymentLinkPage> {
    let filter = LinkFilter {
        store,
        given_up,
        after: cursor::decode(after)?,
        limit: i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX),
    };
    let now = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    let rows = reads::page(tx.conn(), &filter).await?;
    tx.commit().await?;
    let summaries = rows
        .into_iter()
        .map(|row| summary(row, now))
        .collect::<Sales<Vec<_>>>()?;
    let (items, next_cursor) = cursor::page(summaries, PAGE_SIZE, |l: &PaymentLinkSummary| {
        (micros(l.created_at), l.id)
    });
    Ok(PaymentLinkPage { items, next_cursor })
}

pub(crate) async fn find(tx: &mut TenantTx, id: Uuid) -> Sales<LinkRow> {
    let row = reads::by_id(tx.conn(), id).await?;
    row.ok_or_else(|| SalesError::not_found(LINK, id))
}

/// The link as it is at `now`; 404 when the caller can't see it.
pub(crate) async fn link_view(
    tx: &mut TenantTx,
    id: Uuid,
    now: OffsetDateTime,
) -> Sales<PaymentLink> {
    let row = find(tx, id).await?;
    let units = reads::units(tx.conn(), id).await?;
    let lines = line_views(tx, units).await?;
    let status = status_of(&row)?;
    let held_until = row.expires_at + HOLD_MARGIN;
    let holds = status == PaymentLinkStatus::Waiting && now < held_until;
    Ok(PaymentLink {
        expired: is_expired(status, &row, now),
        reserved_until: holds.then_some(held_until),
        customer: customer_of(&row),
        payment: payment_of(&row)?,
        unsold: unsold_of(&row)?,
        decided_by: person(row.decided_by, row.decider_name),
        status: status.into(),
        id: row.id,
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        url: row.url,
        url_problem: None,
        description: row.description,
        created_at: row.created_at,
        created_by: UserRef {
            id: row.created_by,
            display_name: row.author_name,
        },
        expires_at: row.expires_at,
        note: row.note,
        lines,
        subtotal_cents: row.subtotal_cents,
        discount_cents: row.discount_cents,
        total_cents: row.total_cents,
        decided_at: row.decided_at,
        sale_id: row.sale_id,
        refunded_at: row.refunded_at,
    })
}

async fn line_views(tx: &mut TenantTx, units: Vec<LinkUnitRow>) -> Sales<Vec<PaymentLinkLine>> {
    let ids: Vec<Uuid> = units.iter().map(|unit| unit.variant_id).collect();
    let variants: HashMap<Uuid, VariantRef> = catalog::variant_facts(tx, &ids)
        .await?
        .into_iter()
        .map(|facts| (facts.reference.id, facts.reference))
        .collect();
    let line = |unit: LinkUnitRow| {
        let variant = variants.get(&unit.variant_id);
        let variant = variant.ok_or_else(|| SalesError::not_found("variant", unit.variant_id))?;
        Ok(PaymentLinkLine {
            code: unit.code,
            variant: variant.clone(),
            unit_price_cents: unit.unit_price_cents,
        })
    };
    units.into_iter().map(line).collect()
}

fn summary(row: LinkRow, now: OffsetDateTime) -> Sales<PaymentLinkSummary> {
    let status = status_of(&row)?;
    Ok(PaymentLinkSummary {
        expired: is_expired(status, &row, now),
        customer: customer_of(&row),
        unsold: unsold_of(&row)?,
        status: status.into(),
        id: row.id,
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        url: row.url,
        description: row.description,
        unit_count: row.unit_count,
        total_cents: row.total_cents,
        created_at: row.created_at,
        expires_at: row.expires_at,
    })
}

pub(crate) fn status_of(row: &LinkRow) -> Sales<PaymentLinkStatus> {
    PaymentLinkStatus::parse(&row.status).ok_or_else(|| corrupt("payment link status", &row.status))
}

pub(crate) fn is_expired(status: PaymentLinkStatus, row: &LinkRow, now: OffsetDateTime) -> bool {
    status == PaymentLinkStatus::Waiting && now >= row.expires_at
}

fn person(id: Option<Uuid>, name: Option<String>) -> Option<UserRef> {
    let (id, display_name) = id.zip(name)?;
    Some(UserRef { id, display_name })
}

fn customer_of(row: &LinkRow) -> Option<CustomerRef> {
    let (id, name) = row.customer_id.zip(row.customer_name.clone())?;
    Some(CustomerRef { id, name })
}

fn payment_of(row: &LinkRow) -> Sales<Option<LinkPayment>> {
    let (Some(method), Some(confirmer)) = (row.method.as_deref(), row.confirmed_by.as_deref())
    else {
        return Ok(None);
    };
    let parsed =
        PaymentMethod::parse(method).ok_or_else(|| corrupt("payment link method", method))?;
    let confirmed_by = match confirmer {
        "seller" => LinkConfirmer::Seller,
        "infinitepay" => LinkConfirmer::Infinitepay,
        other => return Err(corrupt("payment link confirmer", other)),
    };
    Ok(Some(LinkPayment {
        method: parsed.into(),
        confirmed_by,
        paid_cents: row.paid_cents,
        installments: row.installments,
        receipt_url: row.receipt_url.clone(),
    }))
}

fn unsold_of(row: &LinkRow) -> Sales<Option<Unsold>> {
    let (Some(reason), Some(detail)) = (row.unsold_reason.as_deref(), row.unsold_detail.clone())
    else {
        return Ok(None);
    };
    let reason = match reason {
        "given_up" => UnsoldReason::GivenUp,
        "unit_unavailable" => UnsoldReason::UnitUnavailable,
        "customer_archived" => UnsoldReason::CustomerArchived,
        "refused" => UnsoldReason::Refused,
        other => return Err(corrupt("payment link refusal", other)),
    };
    Ok(Some(Unsold { reason, detail }))
}
