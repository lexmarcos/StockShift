//! Old debts for the 0036 rule tests, written statement by statement as the
//! sales module writes them, for the fiado shop's customer.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use sqlx::PgPool;
use uuid::Uuid;

use super::fiado::FiadoShop;
use super::support::*;

/// Recorded at noon on December 10, 2026 in America/Fortaleza.
pub const RECORDED_AT: &str = "2026-12-10 15:00:00+00";

/// (kind, cents, day).
pub type Line = (&'static str, i64, Option<&'static str>);

/// A card of the shop's customer; days are `YYYY-MM-DD`.
#[derive(Debug)]
pub struct Card {
    pub store: Uuid,
    pub opening: i64,
    pub amount: i64,
    pub as_of: String,
    pub due_on: Option<String>,
    pub recorded_at: String,
    pub lines: Vec<Line>,
}

/// `cents` owed in `store` as of December 1, no lines, no deadline.
pub fn owed(store: Uuid, cents: i64) -> Card {
    Card {
        store,
        opening: cents,
        amount: cents,
        as_of: "2026-12-01".to_owned(),
        due_on: None,
        recorded_at: RECORDED_AT.to_owned(),
        lines: Vec::new(),
    }
}

impl Card {
    pub fn true_on(mut self, day: &str) -> Self {
        self.as_of = day.to_owned();
        self
    }

    pub fn with_lines(mut self, lines: Vec<Line>) -> Self {
        self.lines = lines;
        self
    }

    /// Writes the debt and its lines inside `tx`.
    pub async fn write(&self, tx: &mut Tx, customer: Uuid) -> Result<Uuid, sqlx::Error> {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO old_debts (id, tenant_id, store_id, customer_id, idempotency_key,
                                    opening_cents, amount_cents, line_count, as_of, due_on,
                                    recorded_at)
             VALUES ($1, current_tenant_id(), $2, $3, uuidv7(), $4, $5, $6::int::smallint,
                     $7::text::date, $8::text::date, $9::text::timestamptz)",
        )
        .bind(id)
        .bind(self.store)
        .bind(customer)
        .bind(self.opening)
        .bind(self.amount)
        .bind(i32::try_from(self.lines.len()).unwrap())
        .bind(&self.as_of)
        .bind(&self.due_on)
        .bind(&self.recorded_at)
        .execute(&mut **tx)
        .await?;
        for (position, line) in self.lines.iter().enumerate() {
            run(tx, &card_line_sql(id, position, *line)).await?;
        }
        Ok(id)
    }

    /// Writes it as `actor` and commits.
    pub async fn record(
        &self,
        pool: &PgPool,
        shop: &FiadoShop,
        actor: Uuid,
    ) -> Result<Uuid, sqlx::Error> {
        let mut tx = as_actor(pool, &shop.acme, actor).await;
        let id = self.write(&mut tx, shop.customer).await?;
        tx.commit().await?;
        Ok(id)
    }
}

/// One more line of `debt`, in its store.
pub fn card_line_sql(debt: Uuid, position: usize, (kind, cents, on): Line) -> String {
    let on = on.map_or_else(|| "NULL".to_owned(), |on| format!("'{on}'"));
    format!(
        "INSERT INTO old_debt_lines (tenant_id, old_debt_id, store_id, position, kind,
                                     amount_cents, happened_on)
         SELECT tenant_id, id, store_id, {position}, '{kind}', {cents}, {on}
         FROM old_debts WHERE id = '{debt}'"
    )
}

pub fn void_sql(debt: Uuid) -> String {
    format!(
        "UPDATE old_debts SET voided_at = now(), void_reason = 'Cartão errado' WHERE id = '{debt}'"
    )
}

/// (old debt, amount) of what a payment settled, in settling order.
pub async fn settled_debts(tx: &mut Tx, payment: Uuid) -> Vec<(Uuid, i64)> {
    sqlx::query_as(
        "SELECT a.old_debt_id, a.amount_cents
         FROM old_debt_allocations a JOIN old_debts d ON d.id = a.old_debt_id
         WHERE a.customer_payment_id = $1 ORDER BY d.as_of, d.id",
    )
    .bind(payment)
    .fetch_all(&mut **tx)
    .await
    .unwrap()
}
