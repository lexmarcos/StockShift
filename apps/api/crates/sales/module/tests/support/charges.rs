//! Card charges for the 0025 rule tests, written statement by statement as
//! the sales module writes them.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use sqlx::PgPool;
use uuid::Uuid;

use super::support::*;

pub struct ChargeShop {
    pub acme: Company,
    /// Works only in Natal.
    pub seller: Uuid,
    pub natal: Uuid,
    pub jandu: Uuid,
}

/// Natal (the seller's) and Janduís (the owner's only); `units` units in
/// stock in Natal, codes `code(1)..=code(units)`, 1000 cents each.
pub async fn charge_shop(pool: &PgPool, units: u16) -> ChargeShop {
    let acme = company(pool, "ana@acme.test").await;
    let seller = member(pool, &acme, "seller").await;
    let natal = store(pool, &acme, "Natal", &[seller]).await;
    let jandu = store(pool, &acme, "Janduís", &[]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    let codes: Vec<String> = (1..=units).map(code).collect();
    if units > 0 {
        receive(pool, &acme, acme.owner, (natal, variant), &codes).await;
    }
    ChargeShop {
        acme,
        seller,
        natal,
        jandu,
    }
}

/// A valid order_ref, distinct for each `n`.
pub fn order_ref(n: u8) -> String {
    let mut bytes = [0; sales_domain::ORDER_REF_ENTROPY_BYTES];
    bytes[0] = n % 32;
    bytes[1] = n / 32;
    sales_domain::OrderRef::from_entropy(bytes)
        .as_str()
        .to_owned()
}

/// A credit card charge of 1000 cents in `store`, made now.
pub fn charge_sql(id: Uuid, store: Uuid, n: u8) -> String {
    charge_with_sql(id, store, n, "'credit_card', 1000, 2, now()")
}

/// `terms` = "method, amount, installments, created_at" as SQL.
pub fn charge_with_sql(id: Uuid, store: Uuid, n: u8, terms: &str) -> String {
    format!(
        "INSERT INTO card_charges (id, tenant_id, store_id, idempotency_key, order_ref, method,
                                   amount_cents, installments, created_at)
         VALUES ('{id}', current_tenant_id(), '{store}', uuidv7(), '{}', {terms})",
        order_ref(n)
    )
}

pub fn status_sql(charge: Uuid, to: &str) -> String {
    format!("UPDATE card_charges SET status = '{to}' WHERE id = '{charge}'")
}

/// A committed charge in `store` made by `actor`, taken through `statuses`.
pub async fn charge_in(
    pool: &PgPool,
    shop: &ChargeShop,
    (actor, store): (Uuid, Uuid),
    n: u8,
    statuses: &[&str],
) -> Uuid {
    let id = Uuid::now_v7();
    let mut tx = as_actor(pool, &shop.acme, actor).await;
    run(&mut tx, &charge_sql(id, store, n)).await.unwrap();
    for status in statuses {
        run(&mut tx, &status_sql(id, status)).await.unwrap();
    }
    tx.commit().await.unwrap();
    id
}

/// The seller's approved charge in Natal.
pub async fn approved(pool: &PgPool, shop: &ChargeShop, n: u8) -> Uuid {
    charge_in(pool, shop, (shop.seller, shop.natal), n, &["approved"]).await
}

/// `facts` = "store, method, amount": a payment row made with `charge`.
pub fn payment_with_sql(
    sale: Uuid,
    charge: Uuid,
    (store, method, cents): (Uuid, &str, i64),
) -> String {
    format!(
        "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method,
                                    amount_cents, charge_id)
         VALUES (uuidv7(), current_tenant_id(), '{sale}', '{store}', 0, '{method}', {cents},
                 '{charge}')"
    )
}

/// Sells `code` in Natal by a whole sale (1000 cents) paid with `charge`,
/// inside `tx`; it can commit.
pub async fn sell_with(
    tx: &mut Tx,
    shop: &ChargeShop,
    (code, charge): (&str, Uuid),
) -> Result<Uuid, sqlx::Error> {
    let sale = sale_in(tx, shop.natal).await?;
    run(tx, &sell_sql(code, sale)).await?;
    let line = format!(
        "INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                                 unit_price_cents, unit_cost_cents)
         SELECT tenant_id, '{sale}', store_id, id, code, variant_id, lot_id, 1000, cost_cents
         FROM units WHERE code = '{code}'"
    );
    run(tx, &line).await?;
    run(
        tx,
        &payment_with_sql(sale, charge, (shop.natal, "credit_card", 1000)),
    )
    .await?;
    Ok(sale)
}
