//! inventory_last_costs (migration 0028): the newest recorded cost per
//! variant, company-wide across the store scope, never another company's,
//! and nothing without a tenant and an acting user. Run as the app role.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

/// An entry `id` of `store` written by `actor`, one unit per line
/// `(variant, cost)` (codes from `first_code` on), then stamped at `at`
/// as the superuser: the app role can't choose `created_at`.
async fn entry(
    pool: &PgPool,
    company: &Company,
    (actor, store): (Uuid, Uuid),
    (id, at): (Uuid, &str),
    lines: &[(Uuid, i64)],
    first_code: u16,
) {
    let mut tx = as_actor(pool, company, actor).await;
    sqlx::query(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key)
         VALUES ($1, current_tenant_id(), $2, uuidv7())",
    )
    .bind(id)
    .bind(store)
    .execute(&mut *tx)
    .await
    .unwrap();
    for ((variant, cost), position) in lines.iter().zip(0_i16..) {
        let unit = code(first_code + position.unsigned_abs());
        line(&mut tx, (id, store, position), (*variant, *cost), &unit).await;
    }
    tx.commit().await.unwrap();
    sqlx::query("UPDATE stock_entries SET created_at = $2::timestamptz WHERE id = $1")
        .bind(id)
        .bind(at)
        .execute(pool)
        .await
        .unwrap();
}

/// One item of one unit (`code`) of `variant` at `cost`, in its lot
/// without code or expiry.
async fn line(
    tx: &mut Tx,
    (entry, store, position): (Uuid, Uuid, i16),
    (variant, cost): (Uuid, i64),
    code: &str,
) {
    sqlx::query(
        "INSERT INTO lots (id, tenant_id, variant_id) VALUES (uuidv7(), current_tenant_id(), $1)
         ON CONFLICT ON CONSTRAINT lots_identity_key DO NOTHING",
    )
    .bind(variant)
    .execute(&mut **tx)
    .await
    .unwrap();
    sqlx::query(
        "WITH lot AS (SELECT id FROM lots WHERE variant_id = $4 AND code IS NULL AND expires_on IS NULL),
         item AS (
           INSERT INTO stock_entry_items (tenant_id, entry_id, store_id, position, lot_id,
                                          variant_id, quantity, unit_cost_cents)
           SELECT current_tenant_id(), $1, $2, $3, lot.id, $4, 1, $5 FROM lot RETURNING lot_id)
         INSERT INTO units (id, tenant_id, code, variant_id, lot_id, entry_id, entry_position,
                            cost_cents, store_id)
         SELECT uuidv7(), current_tenant_id(), $6, $4, item.lot_id, $1, $3, $5, $2 FROM item",
    )
    .bind(entry)
    .bind(store)
    .bind(position)
    .bind(variant)
    .bind(cost)
    .bind(code)
    .execute(&mut **tx)
    .await
    .unwrap();
}

/// What the function answers to `tx`, by variant id.
async fn last_costs(tx: &mut Tx, variants: &[Uuid]) -> Vec<(Uuid, i64)> {
    sqlx::query_as(
        "SELECT variant_id, unit_cost_cents FROM inventory_last_costs($1::uuid[])
         ORDER BY variant_id",
    )
    .bind(variants)
    .fetch_all(&mut **tx)
    .await
    .unwrap()
}

fn sorted(mut pairs: Vec<(Uuid, i64)>) -> Vec<(Uuid, i64)> {
    pairs.sort();
    pairs
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_newest_entry_wins_by_time_then_id_then_its_last_line(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let operator = member(&pool, &acme, "stock_operator").await;
    let natal = store(&pool, &acme, "Natal", &[operator]).await;
    let [a, b, c, never] = [
        variant(&pool, &acme, "Kaiak").await,
        variant(&pool, &acme, "Ekos").await,
        variant(&pool, &acme, "Luna").await,
        variant(&pool, &acme, "Nunca").await,
    ];
    let id = Uuid::from_u128;
    let by = (operator, natal);
    // a: the later entry wins over a larger id.
    entry(
        &pool,
        &acme,
        by,
        (id(1), "2026-12-01T10:00:00Z"),
        &[(a, 100)],
        1,
    )
    .await;
    entry(
        &pool,
        &acme,
        by,
        (id(2), "2026-12-01T09:00:00Z"),
        &[(a, 200)],
        2,
    )
    .await;
    // b: stamped in the same instant, the larger id wins, written first or not.
    entry(
        &pool,
        &acme,
        by,
        (id(4), "2026-12-01T11:00:00Z"),
        &[(b, 400)],
        3,
    )
    .await;
    entry(
        &pool,
        &acme,
        by,
        (id(3), "2026-12-01T11:00:00Z"),
        &[(b, 300)],
        4,
    )
    .await;
    // c: two lots in one order: the last line wins.
    let two_lots = [(c, 600), (b, 999), (c, 500)];
    entry(
        &pool,
        &acme,
        by,
        (id(5), "2026-11-01T12:00:00Z"),
        &two_lots,
        5,
    )
    .await;

    let mut tx = as_actor(&pool, &acme, operator).await;
    assert_eq!(
        last_costs(&mut tx, &[a, b, c, never]).await,
        sorted(vec![(a, 100), (b, 400), (c, 500)]),
        "never received: absent; b's 999 is in an older entry"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_store_of_the_company_counts_and_nothing_else_does(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let operator = member(&pool, &acme, "stock_operator").await;
    let receiver = member(&pool, &acme, "stock_operator").await;
    let natal = store(&pool, &acme, "Natal", &[operator]).await;
    store(&pool, &acme, "Janduís", &[receiver]).await;
    let kaiak = variant(&pool, &acme, "Kaiak").await;
    let at = (Uuid::now_v7(), "2026-12-01T10:00:00Z");
    entry(&pool, &acme, (operator, natal), at, &[(kaiak, 4_990)], 1).await;
    let globex = company(&pool, "bia@globex.test").await;
    let lisbon = store(&pool, &globex, "Lisboa", &[]).await;
    let theirs = variant(&pool, &globex, "Kaiak").await;
    let at = (Uuid::now_v7(), "2026-12-02T10:00:00Z");
    entry(
        &pool,
        &globex,
        (globex.owner, lisbon),
        at,
        &[(theirs, 7_000)],
        2,
    )
    .await;

    let mut janduis = as_actor(&pool, &acme, receiver).await;
    let hidden = count(&mut janduis, "SELECT count(*) FROM stock_entry_items").await;
    assert_eq!(hidden, 0, "Natal's entry is outside the receiver's stores");
    assert_eq!(
        last_costs(&mut janduis, &[kaiak, theirs]).await,
        [(kaiak, 4_990)],
        "Natal's cost reaches Janduís; Globex's variant stays invisible"
    );
    let mut bia = as_actor(&pool, &globex, globex.owner).await;
    assert_eq!(
        last_costs(&mut bia, &[kaiak, theirs]).await,
        [(theirs, 7_000)]
    );
    let mut nobody = as_user(&pool, acme.tenant, None).await;
    assert_eq!(
        last_costs(&mut nobody, &[kaiak]).await,
        Vec::<(Uuid, i64)>::new(),
        "no acting user"
    );
}
