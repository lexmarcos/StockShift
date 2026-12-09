//! Entries, write-offs, lots and store prices (migrations 0013–0014): sizes,
//! idempotency keys and histories hold for direct SQL as the app role.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use std::time::Duration;

use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

struct Shop {
    acme: Company,
    natal: Uuid,
    variant: Uuid,
}

async fn shop(pool: &PgPool) -> Shop {
    let acme = company(pool, "ana@acme.test").await;
    let natal = store(pool, &acme, "Natal", &[]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    Shop {
        acme,
        natal,
        variant,
    }
}

/// Item quantity 1..500 (CHECK), and exactly that many units (deferred).
#[sqlx::test(migrations = "../../../migrations")]
async fn an_item_has_exactly_its_quantity_of_units(pool: PgPool) {
    let shop = shop(&pool).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    receive_in(&mut tx, shop.natal, shop.variant, None, &[code(1), code(2)])
        .await
        .unwrap();
    run(&mut tx, "UPDATE stock_entry_items SET quantity = 3")
        .await
        .unwrap_err();
    let mut short = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let entry = receive_in(&mut short, shop.natal, shop.variant, None, &[code(1)])
        .await
        .unwrap();
    run(
        &mut short,
        &format!("DELETE FROM units WHERE entry_id = '{entry}'"),
    )
    .await
    .unwrap_err();

    let mut missing = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    receive_in(&mut missing, shop.natal, shop.variant, None, &[code(1)])
        .await
        .unwrap();
    run(
        &mut missing,
        "UPDATE stock_entry_items SET unit_cost_cents = 1",
    )
    .await
    .unwrap_err();

    let mut bump = as_superuser(&pool, &shop.acme).await;
    receive_in(&mut bump, shop.natal, shop.variant, None, &[code(1)])
        .await
        .unwrap();
    run(&mut bump, "UPDATE stock_entry_items SET quantity = 2")
        .await
        .unwrap();
    assert_eq!(code_of(&bump.commit().await.unwrap_err()), "SSQTY");

    for quantity in [0, 501] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        receive_in(&mut tx, shop.natal, shop.variant, None, &[code(1)])
            .await
            .unwrap();
        let sql = format!("UPDATE stock_entry_items SET quantity = {quantity}");
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            CHECK_VIOLATION,
            "{quantity}"
        );
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn units_cant_join_an_entry_later(pool: PgPool) {
    let shop = shop(&pool).await;
    let entry = receive(
        &pool,
        &shop.acme,
        shop.acme.owner,
        (shop.natal, shop.variant),
        &[code(1)],
    )
    .await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let (lot,): (Uuid,) = sqlx::query_as("SELECT lot_id FROM units")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    insert_units(&mut tx, entry, shop.natal, (lot, shop.variant), &[code(2)])
        .await
        .unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSQTY");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn an_entry_without_items_never_commits(pool: PgPool) {
    let shop = shop(&pool).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let sql = format!(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key)
         VALUES (uuidv7(), current_tenant_id(), '{}', uuidv7())",
        shop.natal
    );
    run(&mut tx, &sql).await.unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSQTY");
}

/// An item with no unit at all: no unit trigger fires, the item's does.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_item_without_units_never_commits(pool: PgPool) {
    let shop = shop(&pool).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let (entry, lot) = (uuid::Uuid::now_v7(), uuid::Uuid::now_v7());
    let statements = [
        format!(
            "INSERT INTO lots (id, tenant_id, variant_id) VALUES ('{lot}', current_tenant_id(), '{}')",
            shop.variant
        ),
        format!(
            "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key)
             VALUES ('{entry}', current_tenant_id(), '{}', uuidv7())",
            shop.natal
        ),
        format!(
            "INSERT INTO stock_entry_items (tenant_id, entry_id, store_id, position, lot_id, variant_id,
                                            quantity, unit_cost_cents)
             VALUES (current_tenant_id(), '{entry}', '{}', 0, '{lot}', '{}', 1, 500)",
            shop.natal, shop.variant
        ),
    ];
    for sql in statements {
        run(&mut tx, &sql).await.unwrap();
    }
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSQTY");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_write_off_has_1_to_200_units_and_other_needs_a_note(pool: PgPool) {
    let shop = shop(&pool).await;
    let mut empty = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    write_off_in(&mut empty, shop.natal).await.unwrap();
    assert_eq!(code_of(&empty.commit().await.unwrap_err()), "SSQTY");

    let codes: Vec<String> = (1..=201).map(code).collect();
    receive(
        &pool,
        &shop.acme,
        shop.acme.owner,
        (shop.natal, shop.variant),
        &codes,
    )
    .await;
    let mut big = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let id = write_off_in(&mut big, shop.natal).await.unwrap();
    run(
        &mut big,
        &format!("UPDATE units SET status = 'written_off', write_off_id = '{id}'"),
    )
    .await
    .unwrap();
    assert_eq!(code_of(&big.commit().await.unwrap_err()), "SSQTY");

    let mut other = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let sql = format!(
        "INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason)
         VALUES (uuidv7(), current_tenant_id(), '{}', uuidv7(), 'other')",
        shop.natal
    );
    assert_eq!(
        code_of(&run(&mut other, &sql).await.unwrap_err()),
        CHECK_VIOLATION
    );
}

/// The same key twice: the second insert waits for the first transaction
/// and then inserts nothing (ON CONFLICT DO NOTHING on the unique key).
#[sqlx::test(migrations = "../../../migrations")]
async fn one_entry_per_idempotency_key_even_concurrently(pool: PgPool) {
    let shop = shop(&pool).await;
    let key = Uuid::now_v7();
    let insert = format!(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key)
         VALUES (uuidv7(), current_tenant_id(), '{}', '{key}')
         ON CONFLICT ON CONSTRAINT stock_entries_idempotency_key DO NOTHING",
        shop.natal
    );
    let mut first = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    run(&mut first, &insert).await.unwrap();

    let (pool2, tenant, owner, sql) = (
        pool.clone(),
        shop.acme.tenant,
        shop.acme.owner,
        insert.clone(),
    );
    let second = tokio::spawn(async move {
        let mut tx = as_user(&pool2, tenant, Some(owner)).await;
        let done = sqlx::query(sqlx::AssertSqlSafe(sql))
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        done.rows_affected()
    });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !second.is_finished(),
        "the same key must wait for the first transaction"
    );
    let entry = format!("SELECT id FROM stock_entries WHERE idempotency_key = '{key}'");
    let (entry,): (Uuid,) = sqlx::query_as(sqlx::AssertSqlSafe(entry))
        .fetch_one(&mut *first)
        .await
        .unwrap();
    item_with_unit(&mut first, entry, &shop).await;
    first.commit().await.unwrap();
    assert_eq!(
        second.await.unwrap(),
        0,
        "the second request inserted nothing"
    );
    let plain = format!(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key) VALUES (uuidv7(), current_tenant_id(), '{}', '{key}')",
        shop.natal
    );
    let mut third = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    assert_eq!(
        code_of(&run(&mut third, &plain).await.unwrap_err()),
        UNIQUE_VIOLATION
    );
}

async fn item_with_unit(tx: &mut Tx, entry: Uuid, shop: &Shop) {
    let lot = format!(
        "INSERT INTO lots (id, tenant_id, variant_id, code) VALUES (uuidv7(), current_tenant_id(), '{}', 'L-{entry}') RETURNING id",
        shop.variant
    );
    let (lot,): (Uuid,) = sqlx::query_as(sqlx::AssertSqlSafe(lot))
        .fetch_one(&mut **tx)
        .await
        .unwrap();
    let item = format!(
        "INSERT INTO stock_entry_items (tenant_id, entry_id, store_id, position, lot_id, variant_id, quantity, unit_cost_cents)
         VALUES (current_tenant_id(), '{entry}', '{}', 0, '{lot}', '{}', 1, 500)",
        shop.natal, shop.variant
    );
    run(tx, &item).await.unwrap();
    insert_units(tx, entry, shop.natal, (lot, shop.variant), &[code(9)])
        .await
        .unwrap();
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_lot_is_one_row_per_variant_code_and_expiry_nulls_included(pool: PgPool) {
    let shop = shop(&pool).await;
    for (code, expiry) in [
        ("NULL", "NULL"),
        ("'L1'", "NULL"),
        ("NULL", "'2027-01-31'"),
        ("'L1'", "'2027-01-31'"),
    ] {
        let sql = format!(
            "INSERT INTO lots (id, tenant_id, variant_id, code, expires_on)
             VALUES (uuidv7(), current_tenant_id(), '{}', {code}, {expiry})",
            shop.variant
        );
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        run(&mut tx, &sql).await.unwrap();
        let again = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(
            again.as_database_error().unwrap().constraint(),
            Some("lots_identity_key"),
            "{code} {expiry}"
        );
    }
}

/// Every override set, changed or removed is in the history, with the
/// acting user; an unchanged price adds nothing.
#[sqlx::test(migrations = "../../../migrations")]
async fn store_price_changes_are_recorded_with_their_author(pool: PgPool) {
    let shop = shop(&pool).await;
    let manager = member(&pool, &shop.acme, "manager").await;
    sqlx::query("INSERT INTO user_stores (tenant_id, user_id, store_id) VALUES ($1, $2, $3)")
        .bind(shop.acme.tenant)
        .bind(manager)
        .bind(shop.natal)
        .execute(&pool)
        .await
        .unwrap();
    let (store, variant) = (shop.natal, shop.variant);
    let statements = [
        format!(
            "INSERT INTO store_prices (tenant_id, store_id, variant_id, sale_price_cents) VALUES (current_tenant_id(), '{store}', '{variant}', 900)"
        ),
        "UPDATE store_prices SET sale_price_cents = 900".to_owned(),
        "UPDATE store_prices SET sale_price_cents = 800".to_owned(),
        "DELETE FROM store_prices".to_owned(),
    ];
    for sql in statements {
        let mut tx = as_actor(&pool, &shop.acme, manager).await;
        run(&mut tx, &sql).await.unwrap();
        tx.commit().await.unwrap();
    }
    let mut tx = as_actor(&pool, &shop.acme, manager).await;
    let history: Vec<(Option<i64>, Uuid)> = sqlx::query_as(
        "SELECT sale_price_cents, changed_by FROM store_price_changes ORDER BY changed_at, id",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    assert_eq!(
        history,
        [(Some(900), manager), (Some(800), manager), (None, manager)]
    );
    let negative = format!(
        "INSERT INTO store_prices (tenant_id, store_id, variant_id, sale_price_cents) VALUES (current_tenant_id(), '{store}', '{variant}', -1)"
    );
    assert_eq!(
        code_of(&run(&mut tx, &negative).await.unwrap_err()),
        CHECK_VIOLATION
    );
}
