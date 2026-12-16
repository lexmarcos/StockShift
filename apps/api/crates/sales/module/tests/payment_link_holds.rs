//! Migration 0027: what a waiting link's reservation stops (a sale, a
//! write-off, a transfer, a count's bring_here), exactly until its deadline
//! plus the margin, judged on the instant each document carries; and what a
//! count's closing leaves alone. Links are made in 2020 and in 2100, so a
//! rule that read now() would be wrong in one of them.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/links.rs"]
mod links;

use links::*;
use support::*;

const ERAS: [&str; 2] = [T0, "timestamptz '2100-03-10 12:00:00Z'"];

/// Takes `code(n)` out of Natal the way `how` says, judged `at`, inside `tx`.
async fn take(
    tx: &mut Tx,
    shop: &LinkShop,
    (how, n): (&str, u16),
    at: &str,
) -> Result<(), sqlx::Error> {
    let (code, natal, jandu) = (code(n), shop.natal, shop.jandu);
    let sql = match how {
        "sell" => {
            let sale = Uuid::now_v7();
            let sql = format!(
                "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, subtotal_cents,
                                    discount_cents, total_cents, sold_at)
                 VALUES ('{sale}', current_tenant_id(), '{natal}', uuidv7(), 1000, 0, 1000, {at})"
            );
            run(tx, &sql).await?;
            format!(
                "SELECT inventory_sell_units('{sale}', ARRAY(SELECT id FROM units WHERE code = '{code}'))"
            )
        }
        "write_off" => {
            let id = Uuid::now_v7();
            let sql = format!(
                "INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, judged_at)
                 VALUES ('{id}', current_tenant_id(), '{natal}', uuidv7(), 'damaged', {at})"
            );
            run(tx, &sql).await?;
            format!(
                "UPDATE units SET status = 'written_off', write_off_id = '{id}' WHERE code = '{code}'"
            )
        }
        "send" => {
            let id = Uuid::now_v7();
            let sql = format!(
                "INSERT INTO transfers (id, tenant_id, from_store_id, to_store_id, idempotency_key,
                                        judged_at)
                 VALUES ('{id}', current_tenant_id(), '{natal}', '{jandu}', uuidv7(), {at})"
            );
            run(tx, &sql).await?;
            send_sql(&code, id)
        }
        _ => {
            // Closed by hand: the closing itself skips what it can't move.
            let id = count_in(tx, jandu).await?;
            run(tx, &scan_sql(id, jandu, &code)).await?;
            let settle = "ALTER TABLE stock_counts DISABLE TRIGGER stock_counts_b_settle";
            run(tx, settle).await?;
            run(tx, &close_sql(id, "keep", at)).await?;
            format!(
                "UPDATE units SET store_id = '{jandu}', count_id = '{id}' WHERE code = '{code}'"
            )
        }
    };
    run(tx, &sql).await
}

fn close_sql(count: Uuid, missing: &str, at: &str) -> String {
    format!(
        "UPDATE stock_counts SET status = 'closed', missing_resolution = '{missing}',
                bring_here = true, judged_at = {at} WHERE id = '{count}'"
    )
}

/// As the superuser: the guard binds every role.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_reserved_unit_goes_nowhere_until_the_margin_passes(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    for (n, era) in (1..).zip(ERAS) {
        link_at(&pool, &shop, &[n], era).await;
        let year = if n == 1 { 2020 } else { 2100 };
        for how in ["sell", "write_off", "send", "move_by_count"] {
            for (offset, free) in [
                ("0 seconds", false),
                ("24 hours 599 seconds", false),
                ("24 hours 10 minutes", true),
            ] {
                let mut tx = as_superuser(&pool, &shop.acme).await;
                let at = format!("({era} + interval '{offset}')");
                let taken = take(&mut tx, &shop, (how, n), &at).await;
                assert_eq!(taken.is_ok(), free, "{how} at {at}: {taken:?}");
                if let Err(refused) = taken {
                    assert_eq!(code_of(&refused), "SSUNT", "{how}: {refused}");
                    let says = format!(
                        "unit {} is reserved by a payment link until {year}-03-11T12:10:00Z",
                        code(n)
                    );
                    assert!(refused.to_string().contains(&says), "{how}: {refused}");
                }
            }
        }
    }
}

/// Only a waiting link reserves.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_given_up_or_paid_link_reserves_nothing(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    for n in [1, 2] {
        let id = link(&pool, &shop, &[n]).await;
        done(&pool, &shop, &give_up_sql(id)).await;
        if n == 2 {
            done(&pool, &shop, &settle_sql(id, &after("2 hours"))).await;
        }
        let mut tx = as_superuser(&pool, &shop.acme).await;
        take(&mut tx, &shop, ("sell", n), &after("3 hours"))
            .await
            .unwrap();
    }
}

/// A document written without an instant (none does, outside tests) is
/// judged on the database's clock, never taken as free.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_document_without_an_instant_is_judged_now(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    link_at(&pool, &shop, &[1], "now()").await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let refused = take(&mut tx, &shop, ("write_off", 1), "NULL").await;
    assert_eq!(code_of(&refused.unwrap_err()), "SSUNT");
    let mut tx = as_superuser(&pool, &shop.acme).await;
    take(&mut tx, &shop, ("write_off", 2), "NULL")
        .await
        .unwrap();
}

async fn place(tx: &mut Tx, n: u16) -> (String, Uuid) {
    sqlx::query_as("SELECT status, store_id FROM units WHERE code = $1")
        .bind(code(n))
        .fetch_one(&mut **tx)
        .await
        .unwrap()
}

/// Natal's units 1 (reserved) and 2, neither scanned; 3 (reserved) and 4
/// scanned by a count of Janduís. Both counts expect or report what is
/// there, reserved or not; closing acts only on the free ones.
#[sqlx::test(migrations = "../../../migrations")]
async fn closing_a_count_leaves_reserved_units_alone(pool: PgPool) {
    let shop = link_shop(&pool, 4).await;
    link(&pool, &shop, &[1, 3]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let there = count_in(&mut tx, shop.jandu).await.unwrap();
    for n in [3, 4] {
        run(&mut tx, &scan_sql(there, shop.jandu, &code(n)))
            .await
            .unwrap();
    }
    run(&mut tx, &close_sql(there, "write_off", &after("1 hour")))
        .await
        .unwrap();
    let here = count_in(&mut tx, shop.natal).await.unwrap();
    run(&mut tx, &close_sql(here, "write_off", &after("1 hour")))
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let mut tx = as_superuser(&pool, &shop.acme).await;
    for (n, status, store) in [
        (1, "in_stock", shop.natal),
        (2, "written_off", shop.natal),
        (3, "in_stock", shop.natal),
        (4, "in_stock", shop.jandu),
    ] {
        assert_eq!(
            place(&mut tx, n).await,
            (status.to_owned(), store),
            "unit {n}"
        );
    }
    let missing = format!(
        "SELECT count(*) FROM stock_count_lines WHERE count_id = '{here}' AND place = 'missing'"
    );
    assert_eq!(
        count(&mut tx, &missing).await,
        3,
        "1, 2 and 3 were expected"
    );
    let judged = format!(
        "SELECT count(*) FROM write_offs WHERE count_id = '{here}' AND judged_at = {}",
        after("1 hour")
    );
    assert_eq!(count(&mut tx, &judged).await, 1);

    // Only reserved ones missing: no empty write-off. Once the link lapsed,
    // they are written off like any other.
    for (at, write_offs, status) in [("2 hours", 1, "in_stock"), ("30 hours", 2, "written_off")] {
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let again = count_in(&mut tx, shop.natal).await.unwrap();
        run(&mut tx, &close_sql(again, "write_off", &after(at)))
            .await
            .unwrap();
        tx.commit().await.unwrap();
        let mut tx = as_superuser(&pool, &shop.acme).await;
        assert_eq!(
            count(&mut tx, "SELECT count(*) FROM write_offs").await,
            write_offs
        );
        assert_eq!(place(&mut tx, 1).await.0, status, "{at}");
    }
}

/// The link is made while the closing waits for its unit: the closing then
/// sees it and goes on without the unit, instead of failing whole.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_closing_that_waited_for_a_new_link_skips_its_unit(pool: PgPool) {
    let shop = link_shop(&pool, 4).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let here = count_in(&mut tx, shop.natal).await.unwrap();
    let there = count_in(&mut tx, shop.jandu).await.unwrap();
    run(&mut tx, &scan_sql(there, shop.jandu, &code(3)))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    for (count, unit, missing) in [(there, 3, "keep"), (here, 1, "write_off")] {
        let mut making = as_actor(&pool, &shop.acme, shop.seller).await;
        link_in(&mut making, shop.natal, &[unit], T0).await.unwrap();
        let mut closing = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let sql = close_sql(count, missing, &after("1 hour"));
        let closed = tokio::spawn(async move {
            run(&mut closing, &sql).await?;
            closing.commit().await
        });
        until_waiting_on_a_lock(&pool, &closed).await;
        making.commit().await.unwrap();
        closed.await.unwrap().unwrap();
        let mut tx = as_superuser(&pool, &shop.acme).await;
        let stays = ("in_stock".to_owned(), shop.natal);
        assert_eq!(place(&mut tx, unit).await, stays, "unit {unit}");
    }
    let mut tx = as_superuser(&pool, &shop.acme).await;
    assert_eq!(place(&mut tx, 2).await.0, "written_off", "the free one");
}

/// Row security hides a unit of another store: selling it is refused, not
/// silently skipped.
#[sqlx::test(migrations = "../../../migrations")]
async fn selling_units_out_of_reach_is_refused(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let there = (shop.jandu, shop.variant);
    receive(&pool, &shop.acme, shop.acme.owner, there, &[code(2)]).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let (units,): (Vec<Uuid>,) = sqlx::query_as("SELECT array_agg(id) FROM units")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sale_in(&mut tx, shop.natal).await.unwrap();
    let refused = sqlx::query("SELECT inventory_sell_units($1, $2)")
        .bind(sale)
        .bind(units)
        .execute(&mut *tx)
        .await
        .unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT", "{refused}");
    assert!(
        refused.to_string().contains("only 1 of 2 units"),
        "{refused}"
    );
}
