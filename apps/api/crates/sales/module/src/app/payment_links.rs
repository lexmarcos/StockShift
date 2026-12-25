//! Charging by link: the units are reserved and priced like a sale's, the
//! link is stored, and only then, with no transaction open, InfinitePay is
//! asked for its address. If that fails the link stays, without an address:
//! the same request again, or `POST …/url`, asks with the same order (it is
//! built from the stored row), so InfinitePay sees a repeat, not a second
//! purchase.
//!
//! Only the company whose InfinitePay account it is makes links or asks for
//! addresses. What happens to a link afterwards (`payment_link_decisions`)
//! needs neither the account nor InfinitePay.

use inventory::UnitsForSale;
use inventory_domain::{UnitCode, parse_unit_codes};
use kernel::Money;
use platform::auth::AuthContext;
use platform::db::TenantTx;
use sales_domain::{
    BusinessDate, Discount, LINK_LIFETIME, OrderRef, PaymentLinkStatus, SaleTotals,
    check_link_total, link_description, parse_note,
};
use time::OffsetDateTime;
use uuid::Uuid;

use super::error::{Sales, SalesError};
use super::payment_link_read::{LINK, find, is_expired, link_view, status_of};
use super::payment_link_views::{PaymentLink, PaymentLinkAvailability, UrlProblem};
use super::sale_read::corrupt;
use super::selling::{require_customer, sale_time};
use super::{CreateProof, Outcome, SalesDeps, begin};
use crate::gateway::{CheckoutUrl, GatewayError, LinkOrder, PaymentLinkAccount};
use crate::infra::card_charges::fresh_order_ref;
use crate::infra::payment_link_reads::{self as reads, LinkRow};
use crate::infra::payment_links::{self as links, NewLinkRow};

pub(crate) struct NewLink<'a> {
    pub store_id: Uuid,
    pub idempotency_key: Uuid,
    pub unit_codes: Vec<&'a str>,
    pub customer_id: Option<Uuid>,
    pub discount: Discount,
    pub note: Option<&'a str>,
}

/// `NewLink` once its text parsed.
struct Asked {
    store: Uuid,
    key: Uuid,
    codes: Vec<UnitCode>,
    customer: Option<Uuid>,
    discount: Discount,
    note: Option<String>,
}

pub(crate) fn availability(deps: &SalesDeps, proof: &CreateProof) -> PaymentLinkAvailability {
    PaymentLinkAvailability {
        available: account_of(deps, proof.context()).is_some(),
        automatic: false,
    }
}

fn account_of<'a>(deps: &'a SalesDeps, auth: &AuthContext) -> Option<&'a PaymentLinkAccount> {
    let account = deps.payment_links.as_ref()?;
    (account.company == auth.tenant_id()).then_some(account)
}

fn require_account<'a>(deps: &'a SalesDeps, proof: &CreateProof) -> Sales<&'a PaymentLinkAccount> {
    account_of(deps, proof.context()).ok_or(SalesError::LinksNotConfigured)
}

/// Idempotent by key: the same request again returns the same link, asking
/// InfinitePay again if it still has no address.
pub(crate) async fn create_link(
    deps: &SalesDeps,
    proof: &CreateProof,
    input: NewLink<'_>,
) -> Sales<Outcome<PaymentLink>> {
    let account = require_account(deps, proof)?;
    let asked = Asked {
        store: input.store_id,
        key: input.idempotency_key,
        codes: parse_unit_codes(&input.unit_codes)?,
        customer: input.customer_id,
        discount: input.discount,
        note: parse_note("note", input.note)?.map(|note| note.as_str().to_owned()),
    };
    Ok(match store_link(deps, proof, &asked).await? {
        Outcome::Created(id) => Outcome::Created(with_address(deps, proof, account, id).await?),
        Outcome::Replayed(id) => Outcome::Replayed(with_address(deps, proof, account, id).await?),
    })
}

/// Reserves the units and writes the link, or finds the key's. The units
/// are locked before the key is checked again, so a repeat of a request
/// still in flight waits for it and then replays it, like a sale's.
async fn store_link(deps: &SalesDeps, proof: &CreateProof, asked: &Asked) -> Sales<Outcome<Uuid>> {
    let now = deps.clock.now();
    let mut tx = begin(deps, proof.context()).await?;
    if let Some(existing) = reads::by_key(tx.conn(), asked.key).await? {
        return replay(&mut tx, existing, asked).await;
    }
    let time = sale_time(&mut tx, BusinessDate::today(), now).await?;
    let units = inventory::lock_units_for_sale(&mut tx, asked.store, &asked.codes, time).await?;
    if let Some(existing) = reads::by_key(tx.conn(), asked.key).await? {
        return replay(&mut tx, existing, asked).await;
    }
    require_customer(&mut tx, asked.customer).await?;
    let link = new_row(asked, &units, now)?;
    let tenant = proof.context().tenant_id();
    if !links::insert(tx.conn(), tenant, &link, units.units().len()).await? {
        let existing = reads::by_key(tx.conn(), asked.key).await?;
        let existing = existing.ok_or(SalesError::KeyReused(asked.key))?;
        return replay(&mut tx, existing, asked).await;
    }
    links::insert_units(tx.conn(), tenant, (link.id, link.store), units.units())
        .await
        .map_err(|error| units.explain(error))?;
    tx.commit().await?;
    Ok(Outcome::Created(link.id))
}

fn new_row<'a>(
    asked: &'a Asked,
    units: &UnitsForSale,
    now: OffsetDateTime,
) -> Sales<NewLinkRow<'a>> {
    let totals = SaleTotals::compute(units.units().iter().map(|u| u.price), asked.discount)?;
    check_link_total(totals.total)?;
    let first = units.units().first().map(|unit| &unit.variant);
    let description = first.map(|first| {
        link_description(
            &first.product.name,
            first.label.as_deref(),
            units.units().len(),
        )
    });
    Ok(NewLinkRow {
        id: Uuid::now_v7(),
        store: asked.store,
        key: asked.key,
        order_ref: fresh_order_ref()?,
        customer: asked.customer,
        description: description.unwrap_or_default(),
        totals,
        note: asked.note.as_deref(),
        created_at: now,
        expires_at: now + LINK_LIFETIME,
    })
}

/// The key's link, if it is the one asked for: a key used for other units,
/// store, customer, discount or note is a 409, never that link.
async fn replay(tx: &mut TenantTx, existing: LinkRow, asked: &Asked) -> Sales<Outcome<Uuid>> {
    let units = reads::units(tx.conn(), existing.id).await?;
    let mut codes: Vec<&str> = asked.codes.iter().map(UnitCode::as_str).collect();
    codes.sort_unstable();
    let discount = asked.discount.resolve(cents(existing.subtotal_cents)?);
    let same = existing.store_id == asked.store
        && existing.customer_id == asked.customer
        && existing.note == asked.note
        && discount.is_ok_and(|discount| discount.cents() == existing.discount_cents)
        && units.iter().map(|unit| unit.code.as_str()).eq(codes);
    match same {
        true => Ok(Outcome::Replayed(existing.id)),
        false => Err(SalesError::KeyReused(asked.key)),
    }
}

fn cents(value: i64) -> Sales<Money> {
    Money::from_cents(value).map_err(|_| corrupt("payment link amount", &value.to_string()))
}

/// Asks InfinitePay for the address of a link that has none yet. 409 when
/// there is nothing to ask for.
pub(crate) async fn retry_url(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
) -> Sales<PaymentLink> {
    let account = require_account(deps, proof)?;
    let mut tx = begin(deps, proof.context()).await?;
    let row = find(&mut tx, id).await?;
    tx.commit().await?;
    if let Some(why) = no_address_because(&row, deps.clock.now())? {
        return Err(SalesError::StateConflict(format!(
            "{LINK} {id} can't get an address: {why}"
        )));
    }
    with_address(deps, proof, account, id).await
}

/// Why InfinitePay isn't asked for this link's address; `None` = it is.
fn no_address_because(row: &LinkRow, now: OffsetDateTime) -> Sales<Option<&'static str>> {
    let status = status_of(row)?;
    Ok(match status {
        PaymentLinkStatus::Waiting if row.url.is_some() => Some("it already has one"),
        PaymentLinkStatus::Waiting if is_expired(status, row, now) => Some("it expired"),
        PaymentLinkStatus::Waiting => None,
        PaymentLinkStatus::Cancelled => Some("it was given up"),
        PaymentLinkStatus::Sold | PaymentLinkStatus::Paid | PaymentLinkStatus::Refunded => {
            Some("it was already paid")
        }
    })
}

/// The link, with its address asked for if it may still get one. No
/// transaction is open while InfinitePay answers.
async fn with_address(
    deps: &SalesDeps,
    proof: &CreateProof,
    account: &PaymentLinkAccount,
    id: Uuid,
) -> Sales<PaymentLink> {
    let mut tx = begin(deps, proof.context()).await?;
    let row = find(&mut tx, id).await?;
    tx.commit().await?;
    let mut problem = None;
    if no_address_because(&row, deps.clock.now())?.is_none() {
        match account.gateway.create_link(&order_of(&row)?).await {
            Ok(url) => keep_url(deps, proof, id, &url).await?,
            Err(error) => problem = Some(report(id, &error)),
        }
    }
    let mut tx = begin(deps, proof.context()).await?;
    let mut link = link_view(&mut tx, id, deps.clock.now()).await?;
    tx.commit().await?;
    // A repeat of the request may have got the address meanwhile.
    link.url_problem = problem.filter(|_| link.url.is_none());
    Ok(link)
}

/// A problem is InfinitePay's or the network's: the link stands.
fn report(id: Uuid, error: &GatewayError) -> UrlProblem {
    tracing::warn!(link = %id, %error, "no address for a payment link");
    match error {
        GatewayError::Refused(_) => UrlProblem::Refused,
        GatewayError::Unavailable(_) => UrlProblem::Unavailable,
    }
}

async fn keep_url(deps: &SalesDeps, proof: &CreateProof, id: Uuid, url: &CheckoutUrl) -> Sales<()> {
    let mut tx = begin(deps, proof.context()).await?;
    links::set_url(tx.conn(), id, url).await?;
    Ok(tx.commit().await?)
}

/// Only from the stored row, so a repeat is identical.
fn order_of(row: &LinkRow) -> Sales<LinkOrder> {
    Ok(LinkOrder {
        order_ref: OrderRef::parse(&row.order_ref)?,
        total: cents(row.total_cents)?,
        description: row.description.clone(),
        valid_until: row.expires_at,
    })
}
