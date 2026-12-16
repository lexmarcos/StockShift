//! Payment links for the 0026–0027 rule tests, written statement by
//! statement as the sales module writes them. Instants are given as SQL
//! relative to [`T0`], far from the wall clock: a rule that read now()
//! would answer differently.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use sqlx::PgPool;
use uuid::Uuid;

use super::support::*;

/// When links are made. Long past: now() is after every deadline.
pub const T0: &str = "timestamptz '2020-03-10 12:00:00Z'";

/// `T0` plus `offset` ('25 hours').
pub fn after(offset: &str) -> String {
    format!("({T0} + interval '{offset}')")
}

pub struct LinkShop {
    pub acme: Company,
    /// Works only in Natal.
    pub seller: Uuid,
    pub natal: Uuid,
    pub jandu: Uuid,
    pub variant: Uuid,
}

/// Natal (the seller's) and Janduís (the owner's only); units
/// `code(1)..=code(units)` in stock in Natal.
pub async fn link_shop(pool: &PgPool, units: u16) -> LinkShop {
    let acme = company(pool, "ana@acme.test").await;
    let seller = member(pool, &acme, "seller").await;
    let natal = store(pool, &acme, "Natal", &[seller]).await;
    let jandu = store(pool, &acme, "Janduís", &[]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    let codes: Vec<String> = (1..=units).map(code).collect();
    receive(pool, &acme, acme.owner, (natal, variant), &codes).await;
    LinkShop {
        acme,
        seller,
        natal,
        jandu,
        variant,
    }
}

/// A valid order_ref, unique per link.
pub fn ref_of(link: Uuid) -> String {
    let mut bytes = [0; sales_domain::ORDER_REF_ENTROPY_BYTES];
    for (slot, byte) in bytes.iter_mut().zip(link.as_bytes().iter().rev()) {
        *slot = *byte;
    }
    let order_ref = sales_domain::OrderRef::from_entropy(bytes);
    order_ref.as_str().to_owned()
}

/// A link of `units` units of 1000 cents in `store`, discount 0, made `at`.
pub fn link_sql(id: Uuid, store: Uuid, units: usize, at: &str) -> String {
    let cents = units * 1000;
    format!(
        "INSERT INTO payment_links (id, tenant_id, store_id, idempotency_key, order_ref, description,
                                    unit_count, subtotal_cents, discount_cents, total_cents,
                                    created_at, expires_at)
         VALUES ('{id}', current_tenant_id(), '{store}', uuidv7(), '{}', 'Kaiak', {units}, {cents},
                 0, {cents}, {at}, {at} + interval '24 hours')",
        ref_of(id)
    )
}

/// The link's unit `code`, at 1000 cents.
pub fn unit_sql(link: Uuid, store: Uuid, code: &str) -> String {
    format!(
        "INSERT INTO payment_link_units (tenant_id, link_id, store_id, unit_id, code, variant_id,
                                         lot_id, unit_price_cents)
         SELECT tenant_id, '{link}', '{store}', id, code, variant_id, lot_id, 1000
         FROM units WHERE code = '{code}'"
    )
}

/// A whole link of `codes` in `store`, made `at`, inside `tx`.
pub async fn link_in(
    tx: &mut Tx,
    store: Uuid,
    codes: &[u16],
    at: &str,
) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    run(tx, &link_sql(id, store, codes.len(), at)).await?;
    for n in codes {
        run(tx, &unit_sql(id, store, &code(*n))).await?;
    }
    Ok(id)
}

/// The seller's committed link of `codes` in Natal, made `at`.
pub async fn link_at(pool: &PgPool, shop: &LinkShop, codes: &[u16], at: &str) -> Uuid {
    let mut tx = as_actor(pool, &shop.acme, shop.seller).await;
    let id = link_in(&mut tx, shop.natal, codes, at).await.unwrap();
    tx.commit().await.unwrap();
    id
}

/// The same, made at `T0`.
pub async fn link(pool: &PgPool, shop: &LinkShop, codes: &[u16]) -> Uuid {
    link_at(pool, shop, codes, T0).await
}

pub fn settle_sql(link: Uuid, at: &str) -> String {
    format!("SELECT sales_settle_payment_link('{link}', {at}, 'seller', 'pix')")
}

pub fn sell_again_sql(link: Uuid, at: &str) -> String {
    format!("SELECT sales_sell_payment_link('{link}', {at})")
}

pub fn give_up_sql(link: Uuid) -> String {
    format!(
        "UPDATE payment_links SET status = 'cancelled', decided_at = {} WHERE id = '{link}'",
        after("1 hour")
    )
}

pub fn refund_sql(link: Uuid) -> String {
    format!(
        "UPDATE payment_links SET status = 'refunded', refunded_at = {} WHERE id = '{link}'",
        after("30 hours")
    )
}

/// Runs `sql` as the seller and commits.
pub async fn done(pool: &PgPool, shop: &LinkShop, sql: &str) {
    let mut tx = as_actor(pool, &shop.acme, shop.seller).await;
    run(&mut tx, sql).await.unwrap();
    tx.commit().await.unwrap();
}

/// (status, unsold_reason, unsold_detail) of a link.
pub async fn standing(tx: &mut Tx, link: Uuid) -> (String, Option<String>, Option<String>) {
    sqlx::query_as("SELECT status, unsold_reason, unsold_detail FROM payment_links WHERE id = $1")
        .bind(link)
        .fetch_one(&mut **tx)
        .await
        .unwrap()
}

/// A customer, archived or not (superuser setup).
pub async fn customer(pool: &PgPool, shop: &LinkShop) -> Uuid {
    let id = Uuid::now_v7();
    let mut tx = as_actor(pool, &shop.acme, shop.acme.owner).await;
    let sql = format!(
        "INSERT INTO customers (id, tenant_id, name) VALUES ('{id}', current_tenant_id(), 'Bia')"
    );
    run(&mut tx, &sql).await.unwrap();
    tx.commit().await.unwrap();
    id
}
