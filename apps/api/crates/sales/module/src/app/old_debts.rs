//! Recording what a customer already owed on a paper card, and voiding one
//! typed in by mistake. Both take `sales.cancel` (owner, manager): they
//! create or forgive debts. Nothing is sold: no unit, sale or profit.
//!
//! The database keeps the rules (0036): the card adds up, one live old debt
//! per customer and store, no archived customer, voided once and only while
//! nothing was settled of it. Idempotent by key like customer payments.

use catalog::UserRef;
use inventory::StoreRef;
use platform::db::TenantTx;
use sales_domain::{OldDebt, OldDebtLineKind, RawOldDebt, parse_note};
use std::collections::HashMap;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::old_debt_views::{OldDebtLineView, OldDebtView, OldDebtVoid};
use super::receiving::require_visible;
use super::sale_read::corrupt;
use super::{CancelProof, Outcome, SalesDeps, begin};
use crate::infra::old_debts::{self, OldDebtHeader, OldDebtLineRow, OldDebtRow};

pub(crate) struct NewOldDebt<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub card: RawOldDebt<'a>,
}

pub(crate) async fn record_old_debt(
    deps: &SalesDeps,
    proof: &CancelProof,
    customer: Uuid,
    input: NewOldDebt<'_>,
) -> Sales<Outcome<OldDebtView>> {
    let card = OldDebt::parse(&input.card)?;
    let key = input.idempotency_key;
    let mut tx = begin(deps, proof.context()).await?;
    old_debts::lock_customer(tx.conn(), customer).await?;
    let recorded_at = deps.clock.now();
    if let Some((id, owed_by)) = old_debts::by_key(tx.conn(), key).await? {
        if owed_by != customer {
            return Err(SalesError::KeyReused(key));
        }
        let debt = old_debt_view(&mut tx, id, recorded_at).await?;
        tx.commit().await?;
        return Ok(Outcome::Replayed(debt));
    }
    card.recorded_on(inventory::local_date(tx.conn(), recorded_at).await?)?;
    require_visible(&mut tx, customer, input.store_id).await?;
    let header = OldDebtHeader {
        id: Uuid::now_v7(),
        store: input.store_id,
        customer,
        key,
        card: &card,
        recorded_at,
    };
    write(&mut tx, proof, &header).await?;
    let debt = old_debt_view(&mut tx, header.id, recorded_at).await?;
    tx.commit().await?;
    Ok(Outcome::Created(debt))
}

/// The debt and its lines. Under the customer's lock a taken key was not
/// theirs: another customer's, or a debt the caller can't see.
async fn write(tx: &mut TenantTx, proof: &CancelProof, debt: &OldDebtHeader<'_>) -> Sales<()> {
    let tenant = proof.context().tenant_id();
    if !old_debts::insert(tx.conn(), tenant, debt).await? {
        return Err(SalesError::KeyReused(debt.key));
    }
    let place = (debt.id, debt.store);
    old_debts::insert_lines(tx.conn(), tenant, place, debt.card.lines()).await
}

pub(crate) async fn void_old_debt(
    deps: &SalesDeps,
    proof: &CancelProof,
    (customer, debt): (Uuid, Uuid),
    reason: Option<&str>,
) -> Sales<OldDebtView> {
    let reason = parse_note("reason", reason)?;
    let at = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    let void = (at, reason.as_ref().map(|reason| reason.as_str()));
    if !old_debts::void(tx.conn(), (customer, debt), void).await? {
        return Err(SalesError::not_found("old debt", debt));
    }
    let voided = old_debt_view(&mut tx, debt, at).await?;
    tx.commit().await?;
    Ok(voided)
}

async fn old_debt_view(tx: &mut TenantTx, id: Uuid, at: OffsetDateTime) -> Sales<OldDebtView> {
    let today = inventory::local_date(tx.conn(), at).await?;
    let rows = old_debts::old_debts(tx.conn(), id, false).await?;
    old_debt_views(tx, rows, today)
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| SalesError::not_found("old debt", id))
}

/// Old debts with their lines and where they stand on `today`, in the
/// rows' order.
pub(crate) async fn old_debt_views(
    tx: &mut TenantTx,
    rows: Vec<OldDebtRow>,
    today: Date,
) -> Sales<Vec<OldDebtView>> {
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let mut by_debt: HashMap<Uuid, Vec<OldDebtLineView>> = HashMap::new();
    for row in old_debts::lines(tx.conn(), &ids).await? {
        by_debt
            .entry(row.old_debt_id)
            .or_default()
            .push(line_view(row)?);
    }
    Ok(rows
        .into_iter()
        .map(|row| {
            let lines = by_debt.remove(&row.id).unwrap_or_default();
            view(row, lines, today)
        })
        .collect())
}

fn line_view(row: OldDebtLineRow) -> Sales<OldDebtLineView> {
    let kind = OldDebtLineKind::parse(&row.kind)
        .ok_or_else(|| corrupt("old debt line kind", &row.kind))?;
    Ok(OldDebtLineView {
        kind: kind.into(),
        amount_cents: row.amount_cents,
        happened_on: row.happened_on,
        description: row.description,
    })
}

fn view(row: OldDebtRow, lines: Vec<OldDebtLineView>, today: Date) -> OldDebtView {
    let standing = row.standing();
    OldDebtView {
        id: row.id,
        customer_id: row.customer_id,
        opening_cents: row.opening_cents,
        amount_cents: row.amount_cents,
        paid_cents: row.paid_cents,
        open_cents: standing.owed(),
        as_of: row.as_of,
        due_on: row.due_on,
        state: standing.state(today),
        days_late: standing.days_late(today),
        recorded_at: row.recorded_at,
        recorded_by: UserRef {
            id: row.created_by,
            display_name: row.author_name,
        },
        voided: void_view(
            row.voided_at,
            (row.voided_by, row.voider_name),
            row.void_reason,
        ),
        store: StoreRef {
            id: row.store_id,
            name: row.store_name,
        },
        note: row.note,
        lines,
    }
}

fn void_view(
    voided_at: Option<OffsetDateTime>,
    (id, name): (Option<Uuid>, Option<String>),
    reason: Option<String>,
) -> Option<OldDebtVoid> {
    Some(OldDebtVoid {
        voided_at: voided_at?,
        voided_by: UserRef {
            id: id?,
            display_name: name?,
        },
        reason,
    })
}
