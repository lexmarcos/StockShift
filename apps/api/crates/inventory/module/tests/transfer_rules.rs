//! Transfers (migration 0015) hold for direct SQL as the app role: each
//! test tries to break one rule with single-side actors (a member of the
//! origin only, of the destination only, of a third store).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

struct Route {
    acme: Company,
    natal: Uuid,
    jandu: Uuid,
    caico: Uuid,
    natal_op: Uuid,
    jandu_op: Uuid,
    caico_op: Uuid,
}

/// Three stores, one operator each; units 1..=4 in stock in Natal.
async fn route(pool: &PgPool) -> Route {
    let acme = company(pool, "ana@acme.test").await;
    let natal_op = member(pool, &acme, "stock_operator").await;
    let jandu_op = member(pool, &acme, "stock_operator").await;
    let caico_op = member(pool, &acme, "stock_operator").await;
    let natal = store(pool, &acme, "Natal", &[natal_op]).await;
    let jandu = store(pool, &acme, "Janduís", &[jandu_op]).await;
    let caico = store(pool, &acme, "Caicó", &[caico_op]).await;
    let kaiak = variant(pool, &acme, "Kaiak").await;
    let codes: Vec<String> = (1..=4).map(code).collect();
    receive(pool, &acme, natal_op, (natal, kaiak), &codes).await;
    Route {
        acme,
        natal,
        jandu,
        caico,
        natal_op,
        jandu_op,
        caico_op,
    }
}

/// Commits a transfer of `codes` from Natal to `to`, sent by the Natal operator.
async fn sent(pool: &PgPool, r: &Route, to: Uuid, codes: &[u16]) -> Uuid {
    let mut tx = as_actor(pool, &r.acme, r.natal_op).await;
    let id = transfer_in(&mut tx, r.natal, to).await.unwrap();
    for n in codes {
        run(&mut tx, &send_sql(&code(*n), id)).await.unwrap();
    }
    tx.commit().await.unwrap();
    id
}

fn arrive_sql(n: u16, store: Uuid) -> String {
    format!(
        "UPDATE units SET status = 'in_stock', store_id = '{store}' WHERE code = '{}'",
        code(n)
    )
}

async fn status_of(pool: &PgPool, r: &Route, n: u16) -> String {
    let mut tx = as_actor(pool, &r.acme, r.acme.owner).await;
    let (status,): (String,) = sqlx::query_as("SELECT status FROM units WHERE code = $1")
        .bind(code(n))
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    status
}

#[sqlx::test(migrations = "../../../migrations")]
async fn both_sides_see_a_unit_in_transit_and_nobody_else(pool: PgPool) {
    let r = route(&pool).await;
    let id = sent(&pool, &r, r.jandu, &[1]).await;
    let unit = format!("SELECT count(*) FROM units WHERE code = '{}'", code(1));
    let history = format!(
        "SELECT count(*) FROM unit_movements m JOIN units u ON u.id = m.unit_id WHERE u.code = '{}'",
        code(1)
    );
    let transfer = format!("SELECT count(*) FROM transfers WHERE id = '{id}'");
    let lines = format!("SELECT count(*) FROM transfer_units WHERE transfer_id = '{id}'");
    for (actor, seen) in [(r.natal_op, 1), (r.jandu_op, 1), (r.caico_op, 0)] {
        let mut tx = as_actor(&pool, &r.acme, actor).await;
        assert_eq!(count(&mut tx, &unit).await, seen);
        assert_eq!(
            count(&mut tx, &history).await,
            2 * seen,
            "received + transferred_out"
        );
        assert_eq!(count(&mut tx, &transfer).await, seen);
        assert_eq!(count(&mut tx, &lines).await, seen);
    }
}

/// The definer helpers filter the tenant by hand: another company's owner
/// gets nothing from them.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_definer_helpers_stay_inside_the_company(pool: PgPool) {
    let r = route(&pool).await;
    let id = sent(&pool, &r, r.jandu, &[1]).await;
    let other = company(&pool, "bia@other.test").await;
    let mut tx = as_actor(&pool, &other, other.owner).await;
    let locked = format!("SELECT count(*) FROM inventory_lock_transfer('{id}')");
    assert_eq!(count(&mut tx, &locked).await, 0);
    let names = "SELECT count(*) FROM inventory_store_directory()";
    assert_eq!(count(&mut tx, names).await, 0);
    let active = format!("SELECT inventory_assert_store_active('{}')", r.natal);
    assert_eq!(code_of(&run(&mut tx, &active).await.unwrap_err()), "SSSTA");
    let mut own = as_actor(&pool, &r.acme, r.caico_op).await;
    assert_eq!(
        count(&mut own, names).await,
        3,
        "every store name of the company"
    );
}

/// A unit's transfer and count references change only with the change that
/// sets them (sending, a count's move).
#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_keeps_its_transfer_and_count_references(pool: PgPool) {
    let r = route(&pool).await;
    let id = sent(&pool, &r, r.jandu, &[1]).await;
    let mut setup = as_actor(&pool, &r.acme, r.natal_op).await;
    let counted = count_in(&mut setup, r.natal).await.unwrap();
    setup.commit().await.unwrap();
    let attempts = [
        format!(
            "UPDATE units SET status = 'sold', transfer_id = '{id}' WHERE code = '{}'",
            code(2)
        ),
        format!(
            "UPDATE units SET status = 'sold', count_id = '{counted}' WHERE code = '{}'",
            code(2)
        ),
        format!(
            "UPDATE units SET transfer_id = NULL, status = 'in_stock', store_id = '{}' WHERE code = '{}'",
            r.jandu,
            code(1)
        ),
    ];
    for sql in attempts {
        let mut tx = as_actor(&pool, &r.acme, r.acme.owner).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            "SSUNT",
            "{sql}"
        );
    }
}

/// Only the destination receives, and only into the destination.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_arrives_only_at_its_destination_by_its_people(pool: PgPool) {
    let r = route(&pool).await;
    sent(&pool, &r, r.jandu, &[1]).await;
    // The origin (and a third store) can't move it: invisible to the update.
    for (actor, store) in [
        (r.natal_op, r.jandu),
        (r.natal_op, r.natal),
        (r.caico_op, r.caico),
    ] {
        let mut tx = as_actor(&pool, &r.acme, actor).await;
        run(&mut tx, &arrive_sql(1, store)).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(status_of(&pool, &r, 1).await, "in_transit");
    }
    // Owners reach every store, but the guard keeps the route.
    for store in [r.caico, r.natal] {
        let mut tx = as_actor(&pool, &r.acme, r.acme.owner).await;
        let refused = run(&mut tx, &arrive_sql(1, store)).await.unwrap_err();
        assert_eq!(code_of(&refused), "SSUNT", "{store}");
    }
    // The destination can't put it back at the origin by hand either: the
    // guard (a return needs a completion) fires before the policy would.
    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    let refused = run(&mut tx, &arrive_sql(1, r.natal)).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT");
    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    run(&mut tx, &arrive_sql(1, r.jandu)).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(status_of(&pool, &r, 1).await, "in_stock");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_is_in_one_transfer_and_leaves_from_its_origin(pool: PgPool) {
    let r = route(&pool).await;
    let first = sent(&pool, &r, r.jandu, &[1]).await;
    let mut tx = as_actor(&pool, &r.acme, r.acme.owner).await;
    let second = transfer_in(&mut tx, r.natal, r.caico).await.unwrap();
    let refused = run(&mut tx, &send_sql(&code(1), second)).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT", "already in transit");

    // Into another store's transfer, or a completed one.
    let mut tx = as_actor(&pool, &r.acme, r.acme.owner).await;
    let from_jandu = transfer_in(&mut tx, r.jandu, r.caico).await.unwrap();
    let refused = run(&mut tx, &send_sql(&code(2), from_jandu))
        .await
        .unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT", "not the unit's store");
    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    run(&mut tx, &arrive_sql(1, r.jandu)).await.unwrap();
    run(
        &mut tx,
        &format!("UPDATE transfers SET status = 'completed' WHERE id = '{first}'"),
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let mut tx = as_actor(&pool, &r.acme, r.natal_op).await;
    let refused = run(&mut tx, &send_sql(&code(2), first)).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT", "completed transfer");

    // A Janduís member can't send Natal's units, nor open a transfer there.
    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    let other = transfer_in(&mut tx, r.jandu, r.caico).await.unwrap();
    run(&mut tx, &send_sql(&code(3), other)).await.unwrap();
    let lines = format!("SELECT count(*) FROM transfer_units WHERE transfer_id = '{other}'");
    assert_eq!(count(&mut tx, &lines).await, 0, "nothing sent");
    let refused = transfer_in(&mut tx, r.natal, r.caico).await.unwrap_err();
    assert_eq!(code_of(&refused), PERMISSION_DENIED);

    // Lines follow units only: a second open line is impossible even by hand.
    let mut superuser = as_superuser(&pool, &r.acme).await;
    let one = transfer_in(&mut superuser, r.natal, r.caico).await.unwrap();
    let two = transfer_in(&mut superuser, r.natal, r.jandu).await.unwrap();
    let line = |transfer: Uuid| {
        format!(
            "INSERT INTO transfer_units (tenant_id, transfer_id, unit_id, code, variant_id, lot_id)
             SELECT tenant_id, '{transfer}', id, code, variant_id, lot_id FROM units WHERE code = '{}'",
            code(4)
        )
    };
    run(&mut superuser, &line(one)).await.unwrap();
    let refused = run(&mut superuser, &line(two)).await.unwrap_err();
    assert_eq!(code_of(&refused), UNIQUE_VIOLATION);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn completing_settles_everything_once_and_only_at_the_destination(pool: PgPool) {
    let r = route(&pool).await;
    let back = sent(&pool, &r, r.jandu, &[1, 2]).await;
    let complete = |how: &str| {
        format!(
            "UPDATE transfers SET status = 'completed', missing_resolution = {how} WHERE id = '{back}'"
        )
    };
    let mut tx = as_actor(&pool, &r.acme, r.natal_op).await;
    run(&mut tx, &complete("'return'")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(
        status_of(&pool, &r, 1).await,
        "in_transit",
        "the origin can't complete"
    );

    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    let refused = run(&mut tx, &complete("NULL")).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSTRM");
    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    run(&mut tx, &complete("'return'")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(status_of(&pool, &r, 1).await, "in_stock");
    for how in ["'lost'", "'return'"] {
        let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
        assert_eq!(
            code_of(&run(&mut tx, &complete(how)).await.unwrap_err()),
            "SSTRF"
        );
    }

    // Lost: written off at the origin by one write-off naming the transfer,
    // even though the destination user can't see the origin.
    let gone = sent(&pool, &r, r.jandu, &[3, 4]).await;
    let mut tx = as_actor(&pool, &r.acme, r.jandu_op).await;
    let sql = format!(
        "UPDATE transfers SET status = 'completed', missing_resolution = 'lost' WHERE id = '{gone}'"
    );
    run(&mut tx, &sql).await.unwrap();
    tx.commit().await.unwrap();
    let mut owner = as_actor(&pool, &r.acme, r.acme.owner).await;
    let lost = format!(
        "SELECT count(*) FROM units u JOIN write_offs w ON w.id = u.write_off_id
         WHERE w.transfer_id = '{gone}' AND w.store_id = '{}' AND w.reason = 'lost'
           AND u.store_id = '{}' AND u.status = 'written_off'",
        r.natal, r.natal
    );
    assert_eq!(count(&mut owner, &lost).await, 2);
}

/// A unit sent into a transfer while it is being completed waits for the
/// completion (the guard locks the transfer), then is refused: nothing is
/// left in transit in a completed transfer.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_send_racing_a_completion_waits_and_is_refused(pool: PgPool) {
    let r = route(&pool).await;
    let id = sent(&pool, &r, r.jandu, &[1]).await;
    let mut completing = as_actor(&pool, &r.acme, r.jandu_op).await;
    let sql = format!(
        "UPDATE transfers SET status = 'completed', missing_resolution = 'return' WHERE id = '{id}'"
    );
    run(&mut completing, &sql).await.unwrap();
    let (pool2, tenant, natal_op) = (pool.clone(), r.acme.tenant, r.natal_op);
    let sending = tokio::spawn(async move {
        let mut tx = as_user(&pool2, tenant, Some(natal_op)).await;
        let result = run(&mut tx, &send_sql(&code(2), id)).await;
        (result, tx)
    });
    until_waiting_on_a_lock(&pool, &sending).await;
    completing.commit().await.unwrap();
    let (result, _tx) = sending.await.unwrap();
    assert_eq!(code_of(&result.unwrap_err()), "SSUNT");
}

/// A receipt by direct SQL racing a completion: the unit guard doesn't lock
/// the transfer for a receipt, but the completion holds every unit still in
/// transit, so the receipt waits for it and then finds nothing to receive.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_receipt_racing_a_completion_waits_and_receives_nothing(pool: PgPool) {
    let r = route(&pool).await;
    let id = sent(&pool, &r, r.jandu, &[1]).await;
    let mut completing = as_actor(&pool, &r.acme, r.jandu_op).await;
    let sql = format!(
        "UPDATE transfers SET status = 'completed', missing_resolution = 'return' WHERE id = '{id}'"
    );
    run(&mut completing, &sql).await.unwrap();
    let (pool2, tenant, jandu_op, jandu) = (pool.clone(), r.acme.tenant, r.jandu_op, r.jandu);
    let receiving = tokio::spawn(async move {
        let mut tx = as_user(&pool2, tenant, Some(jandu_op)).await;
        let result = sqlx::query(sqlx::AssertSqlSafe(arrive_sql(1, jandu)))
            .execute(&mut *tx)
            .await
            .map(|done| done.rows_affected());
        (result, tx)
    });
    until_waiting_on_a_lock(&pool, &receiving).await;
    completing.commit().await.unwrap();
    let (result, _tx) = receiving.await.unwrap();
    assert_eq!(result.unwrap(), 0, "returned to the origin, not received");
    assert_eq!(status_of(&pool, &r, 1).await, "in_stock");
    let mut tx = as_actor(&pool, &r.acme, r.natal_op).await;
    let home = format!("SELECT count(*) FROM units WHERE code = '{}'", code(1));
    assert_eq!(count(&mut tx, &home).await, 1, "back at the origin");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn transfers_and_lines_are_written_only_by_their_rules(pool: PgPool) {
    let r = route(&pool).await;
    let id = sent(&pool, &r, r.jandu, &[1]).await;
    let attempts = [
        format!("UPDATE transfers SET note = 'x' WHERE id = '{id}'"),
        format!(
            "UPDATE transfers SET to_store_id = '{}' WHERE id = '{id}'",
            r.caico
        ),
        format!("DELETE FROM transfers WHERE id = '{id}'"),
        "UPDATE transfer_units SET state = 'received'".to_owned(),
        "DELETE FROM transfer_units".to_owned(),
        format!(
            "INSERT INTO transfer_units (tenant_id, transfer_id, unit_id, code, variant_id, lot_id)
             SELECT tenant_id, '{id}', id, code, variant_id, lot_id FROM units"
        ),
    ];
    for sql in attempts {
        let mut tx = as_actor(&pool, &r.acme, r.acme.owner).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            PERMISSION_DENIED,
            "{sql}"
        );
    }
    let mut tx = as_actor(&pool, &r.acme, r.natal_op).await;
    let same = transfer_in(&mut tx, r.natal, r.natal).await.unwrap_err();
    assert_eq!(code_of(&same), CHECK_VIOLATION);

    // Empty transfers never commit; stores with open transfers stay active.
    let mut tx = as_actor(&pool, &r.acme, r.natal_op).await;
    transfer_in(&mut tx, r.natal, r.caico).await.unwrap();
    assert_eq!(code_of(&tx.commit().await.unwrap_err()), "SSQTY");
    let mut tx = as_actor(&pool, &r.acme, r.acme.owner).await;
    let archive = format!("UPDATE stores SET archived = true WHERE id = '{}'", r.jandu);
    assert_eq!(code_of(&run(&mut tx, &archive).await.unwrap_err()), "SSSTA");
}
