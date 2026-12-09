//! The unit life cycle, the movement history and the archived-store rule
//! (migration 0014) hold for direct SQL as the app role; each test tries to
//! break one.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use std::time::Duration;

use inventory_domain::UnitStatus;
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

struct Stocked {
    acme: Company,
    operator: Uuid,
    natal: Uuid,
    variant: Uuid,
}

async fn stocked(pool: &PgPool, codes: &[String]) -> Stocked {
    let acme = company(pool, "ana@acme.test").await;
    let operator = member(pool, &acme, "stock_operator").await;
    let natal = store(pool, &acme, "Natal", &[operator]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    receive(pool, &acme, operator, (natal, variant), codes).await;
    Stocked {
        acme,
        operator,
        natal,
        variant,
    }
}

fn set_status(code: &str, status: &str) -> String {
    let store = if status == "in_transit" {
        "NULL"
    } else {
        "store_id"
    };
    format!("UPDATE units SET status = '{status}', store_id = {store} WHERE code = '{code}'")
}

/// Every pair of statuses: the trigger allows exactly the edges
/// `UnitStatus::change_to` allows (written-off rows get their write-off).
/// As the superuser (with an acting user): the guard binds every role, and
/// the app role's store policy can't hold an in-transit unit until phase B.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_trigger_and_the_domain_agree_on_every_transition(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let natal = shop.natal;
    for from in UnitStatus::ALL {
        for to in UnitStatus::ALL {
            let mut tx = as_superuser(&pool, &shop.acme).await;
            let ready = reach(&mut tx, from, natal).await;
            let sql = transition_sql(to, natal, &mut tx).await;
            let changed = run(&mut tx, &sql).await;
            let allowed = from.change_to(to).is_ok();
            assert!(ready.is_ok(), "{from}: {ready:?}");
            assert_eq!(changed.is_ok(), allowed, "{from} -> {to}: {changed:?}");
            if let Err(error) = changed {
                assert_eq!(code_of(&error), "SSUNT", "{from} -> {to}");
            }
        }
    }
}

/// Brings the unit from in_stock to `status` along allowed edges.
async fn reach(tx: &mut Tx, status: UnitStatus, store: Uuid) -> Result<(), sqlx::Error> {
    match status {
        UnitStatus::InStock => Ok(()),
        other => {
            let sql = transition_sql(other, store, tx).await;
            run(tx, &sql).await
        }
    }
}

async fn transition_sql(to: UnitStatus, store: Uuid, tx: &mut Tx) -> String {
    let unit = code(1);
    match to {
        UnitStatus::WrittenOff => {
            let write_off = write_off_in(tx, store).await.unwrap();
            format!(
                "UPDATE units SET status = 'written_off', write_off_id = '{write_off}' WHERE code = '{unit}'"
            )
        }
        UnitStatus::InStock => format!(
            "UPDATE units SET status = 'in_stock', store_id = '{store}' WHERE code = '{unit}'"
        ),
        other => set_status(&unit, other.as_str()),
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_leaves_from_its_own_store_only(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let other = store(&pool, &shop.acme, "Janduís", &[]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let write_off = write_off_in(&mut tx, other).await.unwrap();
    let sql = format!(
        "UPDATE units SET status = 'written_off', write_off_id = '{write_off}' WHERE code = '{}'",
        code(1)
    );
    let refused = run(&mut tx, &sql).await.unwrap_err();
    assert_eq!(
        refused.as_database_error().unwrap().constraint(),
        Some("units_write_off_store_fkey")
    );

    // Allowed status edges, but leaving or returning through another store.
    let unit = code(1);
    let teleports = [
        format!("UPDATE units SET store_id = '{other}' WHERE code = '{unit}'"),
        format!("UPDATE units SET status = 'sold', store_id = '{other}' WHERE code = '{unit}'"),
    ];
    for sql in teleports {
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            "SSUNT",
            "{sql}"
        );
    }
    let mut sold = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    run(&mut sold, &set_status(&unit, "sold")).await.unwrap();
    let back =
        format!("UPDATE units SET status = 'in_stock', store_id = '{other}' WHERE code = '{unit}'");
    assert_eq!(
        code_of(&run(&mut sold, &back).await.unwrap_err()),
        "SSUNT",
        "returned elsewhere"
    );
}

/// Two write-offs of the same unit at once: the second waits for the
/// first, re-reads the row and is refused; the unit is written off once.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_is_written_off_once_even_concurrently(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let take = |write_off: Uuid| {
        format!(
            "UPDATE units SET status = 'written_off', write_off_id = '{write_off}' WHERE code = '{}'",
            code(1)
        )
    };
    let mut first = as_actor(&pool, &shop.acme, shop.operator).await;
    let first_id = write_off_in(&mut first, shop.natal).await.unwrap();
    run(&mut first, &take(first_id)).await.unwrap();

    let pool2 = pool.clone();
    let (acme, operator, natal) = (shop.acme.tenant, shop.operator, shop.natal);
    let second = tokio::spawn(async move {
        let mut tx = as_user(&pool2, acme, Some(operator)).await;
        let id = write_off_in(&mut tx, natal).await.unwrap();
        let result = run(&mut tx, &take(id)).await;
        (result, tx)
    });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !second.is_finished(),
        "the second write-off must wait for the row lock"
    );
    first.commit().await.unwrap();
    let (result, _tx) = second.await.unwrap();
    assert_eq!(code_of(&result.unwrap_err()), "SSUNT");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn nothing_is_sold_twice(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.operator).await;
    run(&mut tx, &set_status(&code(1), "sold")).await.unwrap();
    tx.commit().await.unwrap();
    let mut again = as_actor(&pool, &shop.acme, shop.operator).await;
    assert_eq!(
        code_of(
            &run(&mut again, &set_status(&code(1), "sold"))
                .await
                .unwrap_err()
        ),
        "SSUNT"
    );
}

/// Every received unit and every change has its movement, by the actor.
#[sqlx::test(migrations = "../../../migrations")]
async fn every_change_writes_its_movement(pool: PgPool) {
    let shop = stocked(&pool, &[code(1), code(2)]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let write_off = write_off_in(&mut tx, shop.natal).await.unwrap();
    let sql = format!(
        "UPDATE units SET status = 'written_off', write_off_id = '{write_off}' WHERE code = '{}'",
        code(1)
    );
    run(&mut tx, &sql).await.unwrap();
    tx.commit().await.unwrap();

    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let rows: Vec<(String, String, Uuid, Option<String>)> = sqlx::query_as(
        "SELECT u.code, m.kind, m.by_user, m.reference_kind FROM unit_movements m
         JOIN units u ON u.id = m.unit_id ORDER BY u.code, m.at, m.id",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    let mut expected = vec![
        (
            code(1),
            "received".to_owned(),
            shop.operator,
            Some("entry".to_owned()),
        ),
        (
            code(1),
            "written_off".to_owned(),
            shop.acme.owner,
            Some("write_off".to_owned()),
        ),
        (
            code(2),
            "received".to_owned(),
            shop.operator,
            Some("entry".to_owned()),
        ),
    ];
    expected.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(rows, expected);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn movements_cant_be_forged_edited_or_deleted(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let attempts = [
        "UPDATE unit_movements SET kind = 'sold'".to_owned(),
        "DELETE FROM unit_movements".to_owned(),
        format!(
            "INSERT INTO unit_movements (tenant_id, unit_id, kind, by_user)
             SELECT tenant_id, id, 'sold', '{}' FROM units",
            shop.operator
        ),
        "UPDATE units SET cost_cents = 0".to_owned(),
        "UPDATE units SET code = '2222222'".to_owned(),
        "DELETE FROM units".to_owned(),
        "UPDATE stock_entries SET note = 'x'".to_owned(),
        "DELETE FROM stock_entry_items".to_owned(),
        "UPDATE lots SET expires_on = '2099-01-01'".to_owned(),
        "INSERT INTO store_price_changes (tenant_id, store_id, variant_id, changed_by)
         SELECT tenant_id, id, id, id FROM stores"
            .to_owned(),
    ];
    for sql in attempts {
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let refused = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code_of(&refused), PERMISSION_DENIED, "{sql}");
    }
}

/// Without an acting user nothing is received or changed: documents and
/// movements always name who did it.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_unset_actor_is_refused(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let mut superuser = pool.begin().await.unwrap();
    let sql = format!(
        "SELECT set_config('app.tenant_id', '{}', true)",
        shop.acme.tenant
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .execute(&mut *superuser)
        .await
        .unwrap();
    let refused = receive_in(&mut superuser, shop.natal, shop.variant, None, &[code(2)]).await;
    assert_eq!(code_of(&refused.unwrap_err()), "SSACT");
    let mut superuser = pool.begin().await.unwrap();
    let sold = run(&mut superuser, &set_status(&code(1), "sold")).await;
    assert_eq!(code_of(&sold.unwrap_err()), "SSACT");
    // A document without units yet: only the author stamp can refuse it.
    let mut superuser = pool.begin().await.unwrap();
    let document = write_off_in(&mut superuser, shop.natal).await;
    assert_eq!(code_of(&document.unwrap_err()), "SSACT");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn units_are_received_in_stock_in_their_entrys_store(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let other = store(&pool, &shop.acme, "Janduís", &[]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let entry = receive_in(&mut tx, shop.natal, shop.variant, None, &[code(2)])
        .await
        .unwrap();
    let (lot,): (Uuid,) = sqlx::query_as("SELECT lot_id FROM units WHERE code = $1")
        .bind(code(2))
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    let wrong_store = insert_units(&mut tx, entry, other, (lot, shop.variant), &[code(3)]).await;
    assert_eq!(code_of(&wrong_store.unwrap_err()), "SSUNT");
}

/// A code whose check character is wrong never reaches the table.
#[sqlx::test(migrations = "../../../migrations")]
async fn only_valid_unit_codes_are_stored(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    for (raw, expected) in [
        ("7K3QX9A", Some(CHECK_VIOLATION)),
        ("7k3qx9m", Some(CHECK_VIOLATION)),
        ("7K3QX9M", None),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let result = receive_in(&mut tx, shop.natal, shop.variant, None, &[raw.to_owned()]).await;
        assert_eq!(
            result.as_ref().err().map(code_of).as_deref(),
            expected,
            "{raw}"
        );
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn archived_stores_take_no_stock_and_stores_with_stock_stay_active(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let archive = format!(
        "UPDATE stores SET archived = true WHERE id = '{}'",
        shop.natal
    );
    assert_eq!(code_of(&run(&mut tx, &archive).await.unwrap_err()), "SSSTA");

    let empty = store(&pool, &shop.acme, "Vazia", &[]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    run(
        &mut tx,
        &format!("UPDATE stores SET archived = true WHERE id = '{empty}'"),
    )
    .await
    .unwrap();
    let refused = receive_in(&mut tx, empty, shop.variant, None, &[code(2)]).await;
    assert_eq!(code_of(&refused.unwrap_err()), "SSSTA");
}

/// An entry and an archive of the same (empty) store, at once: whichever
/// locks the store row first wins and the other is refused; never an
/// archived store holding stock.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_entry_racing_an_archive_never_leaves_stock_in_an_archived_store(pool: PgPool) {
    let shop = stocked(&pool, &[code(1)]).await;
    let empty = store(&pool, &shop.acme, "Vazia", &[]).await;
    let mut entry = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    receive_in(&mut entry, empty, shop.variant, None, &[code(2)])
        .await
        .unwrap();

    let (pool2, tenant, owner) = (pool.clone(), shop.acme.tenant, shop.acme.owner);
    let archive = tokio::spawn(async move {
        let mut tx = as_user(&pool2, tenant, Some(owner)).await;
        let result = run(
            &mut tx,
            &format!("UPDATE stores SET archived = true WHERE id = '{empty}'"),
        )
        .await;
        (result, tx)
    });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !archive.is_finished(),
        "the archive must wait for the entry's store lock"
    );
    entry.commit().await.unwrap();
    let (result, _tx) = archive.await.unwrap();
    assert_eq!(code_of(&result.unwrap_err()), "SSSTA");
}
