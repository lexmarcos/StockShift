//! Fiado setup for the 0024 rule tests: a shop whose seller works only in
//! Natal, one customer, fiado sales written statement by statement as the
//! sales module writes them, and customer payments received in Natal.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use sqlx::PgPool;
use uuid::Uuid;

use super::support::*;

pub struct FiadoShop {
    pub acme: Company,
    /// Works only in Natal.
    pub seller: Uuid,
    pub natal: Uuid,
    pub jandu: Uuid,
    pub variant: Uuid,
    pub customer: Uuid,
}

/// Natal (the seller's) and Janduís (the owner's only); `units` units in
/// stock in Natal, codes `code(1)..=code(units)`; one customer, Maria.
pub async fn fiado_shop(pool: &PgPool, units: u16) -> FiadoShop {
    let acme = company(pool, "ana@acme.test").await;
    let seller = member(pool, &acme, "seller").await;
    let natal = store(pool, &acme, "Natal", &[seller]).await;
    let jandu = store(pool, &acme, "Janduís", &[]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    let codes: Vec<String> = (1..=units).map(code).collect();
    receive(pool, &acme, acme.owner, (natal, variant), &codes).await;
    let customer = Uuid::now_v7();
    let mut tx = as_actor(pool, &acme, seller).await;
    let insert = format!(
        "INSERT INTO customers (id, tenant_id, name) VALUES ('{customer}', current_tenant_id(), 'Maria')"
    );
    run(&mut tx, &insert).await.unwrap();
    tx.commit().await.unwrap();
    FiadoShop {
        acme,
        seller,
        natal,
        jandu,
        variant,
        customer,
    }
}

/// A sale header to the shop's customer (1000 cents) in its Natal store,
/// sold at `sold_at` (an SQL expression), inside `tx`.
pub async fn sale_for(tx: &mut Tx, shop: &FiadoShop, sold_at: &str) -> Uuid {
    sale_header(tx, shop, shop.natal, sold_at).await.unwrap()
}

async fn sale_header(
    tx: &mut Tx,
    shop: &FiadoShop,
    store: Uuid,
    sold_at: &str,
) -> Result<Uuid, sqlx::Error> {
    let sale = Uuid::now_v7();
    let sql = format!(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, customer_id, subtotal_cents,
                            discount_cents, total_cents, sold_at)
         VALUES ('{sale}', current_tenant_id(), '{store}', uuidv7(), '{}', 1000, 0, 1000, {sold_at})",
        shop.customer
    );
    run(tx, &sql).await?;
    Ok(sale)
}

/// A payment row; `terms` = "count, first_due_on" as SQL ("NULL, NULL" for none).
pub fn payment_sql(sale: Uuid, (position, method, cents): (i16, &str, i64), terms: &str) -> String {
    format!(
        "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents,
                                    installment_count, first_due_on)
         VALUES (uuidv7(), current_tenant_id(), '{sale}', (SELECT store_id FROM sales WHERE id = '{sale}'),
                 {position}, '{method}', {cents},
                 {terms})"
    )
}

/// A whole sale of one unit (1000 cents): `fiado` cents in `count`
/// installments from `first` (YYYY-MM-DD), the rest in cash.
pub struct FiadoSale<'a> {
    shop: &'a FiadoShop,
    code: &'a str,
    store: Uuid,
    terms: (i64, i16, &'a str),
    sold_at: String,
}

impl<'a> FiadoSale<'a> {
    pub fn new(shop: &'a FiadoShop, code: &'a str, terms: (i64, i16, &'a str)) -> Self {
        Self {
            shop,
            code,
            store: shop.natal,
            terms,
            // Pinned, so the first due dates the tests pick stay in range.
            sold_at: "2026-12-10 12:00:00+00".to_owned(),
        }
    }

    pub fn sold_at(mut self, at: &str) -> Self {
        self.sold_at = at.to_owned();
        self
    }

    pub fn in_store(mut self, store: Uuid) -> Self {
        self.store = store;
        self
    }

    /// Writes it as `actor` and commits.
    pub async fn commit(self, pool: &PgPool, actor: Uuid) -> Result<Uuid, sqlx::Error> {
        let mut tx = as_actor(pool, &self.shop.acme, actor).await;
        let sold_at = format!("'{}'", self.sold_at);
        let sale = sale_header(&mut tx, self.shop, self.store, &sold_at).await?;
        run(&mut tx, &sell_sql(self.code, sale)).await?;
        run(&mut tx, &line_sql(sale, self.code)).await?;
        let (fiado, count, first) = self.terms;
        if fiado < 1000 {
            let cash = (0, "cash", 1000 - fiado);
            run(&mut tx, &payment_sql(sale, cash, "NULL, NULL")).await?;
        }
        let terms = format!("{count}, '{first}'");
        run(&mut tx, &payment_sql(sale, (1, "fiado", fiado), &terms)).await?;
        tx.commit().await?;
        Ok(sale)
    }
}

pub fn line_sql(sale: Uuid, code: &str) -> String {
    format!(
        "INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                                 unit_price_cents, unit_cost_cents)
         SELECT tenant_id, '{sale}', store_id, id, code, variant_id, lot_id, 1000, cost_cents
         FROM units WHERE code = '{code}'"
    )
}

/// The statement the API runs to record a customer payment in Natal.
pub fn customer_payment_sql(shop: &FiadoShop, id: Uuid, cents: i64) -> String {
    customer_payment_in_sql(shop, shop.natal, id, cents)
}

/// The same, received in `store`.
pub fn customer_payment_in_sql(shop: &FiadoShop, store: Uuid, id: Uuid, cents: i64) -> String {
    format!(
        "INSERT INTO customer_payments (id, tenant_id, store_id, customer_id, idempotency_key,
                                        method, amount_cents, received_at)
         VALUES ('{id}', current_tenant_id(), '{store}', '{}', uuidv7(), 'pix', {cents}, now())",
        shop.customer
    )
}

/// The customer pays `cents` in Natal, received by `actor`; committed.
pub async fn pay(
    pool: &PgPool,
    shop: &FiadoShop,
    actor: Uuid,
    cents: i64,
) -> Result<Uuid, sqlx::Error> {
    pay_in(pool, shop, (actor, shop.natal), cents).await
}

/// The customer pays `cents` in `store`, received by `actor`; committed.
pub async fn pay_in(
    pool: &PgPool,
    shop: &FiadoShop,
    (actor, store): (Uuid, Uuid),
    cents: i64,
) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    let mut tx = as_actor(pool, &shop.acme, actor).await;
    run(&mut tx, &customer_payment_in_sql(shop, store, id, cents)).await?;
    tx.commit().await?;
    Ok(id)
}

/// (number, due_on, amount, voided) of a sale's installments.
pub async fn installments(tx: &mut Tx, sale: Uuid) -> Vec<(i16, String, i64, bool)> {
    sqlx::query_as(
        "SELECT number, due_on::text, amount_cents, voided_at IS NOT NULL
         FROM sale_installments WHERE sale_id = $1 ORDER BY number",
    )
    .bind(sale)
    .fetch_all(&mut **tx)
    .await
    .unwrap()
}

/// (sale, number, amount) of what a customer payment settled, in the order
/// payments settle installments.
pub async fn allocations(tx: &mut Tx, payment: Uuid) -> Vec<(Uuid, i16, i64)> {
    sqlx::query_as(
        "SELECT a.sale_id, a.number, a.amount_cents
         FROM customer_payment_allocations a
         JOIN sale_installments i ON i.payment_id = a.payment_id AND i.number = a.number
         JOIN sales s ON s.id = a.sale_id
         WHERE a.customer_payment_id = $1
         ORDER BY i.due_on, s.sold_at, s.id, i.number",
    )
    .bind(payment)
    .fetch_all(&mut **tx)
    .await
    .unwrap()
}

pub fn refund_sql(shop: &FiadoShop, sale: Uuid, cents: i64) -> String {
    format!(
        "INSERT INTO sale_refunds (tenant_id, sale_id, store_id, position, method, amount_cents)
         VALUES (current_tenant_id(), '{sale}', '{}', 0, 'pix', {cents})",
        shop.natal
    )
}
