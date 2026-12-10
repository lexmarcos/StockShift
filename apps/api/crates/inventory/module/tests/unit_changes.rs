//! The unit guard (migrations 0016–0017) agrees with
//! `inventory_domain::UnitChange`: every named change, tried from every
//! status with its context in place (transfer open or completed that way, a
//! write-off, a closed count), is accepted exactly when `UnitStatus::apply`
//! accepts it, recording the movement kind `movement_kind` names. As the
//! superuser (with an acting user): the guard binds every role.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use inventory_domain::{UnitChange, UnitStatus};
use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

#[derive(Clone, Copy)]
struct Place {
    natal: Uuid,
    jandu: Uuid,
    /// An open transfer Natal → Janduís (the unit's, once sent).
    transfer: Uuid,
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_guard_and_the_domain_agree_on_every_change(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &acme, "Natal", &[]).await;
    let jandu = store(&pool, &acme, "Janduís", &[]).await;
    let kaiak = variant(&pool, &acme, "Kaiak").await;
    receive(&pool, &acme, acme.owner, (natal, kaiak), &[code(1)]).await;
    for from in UnitStatus::ALL {
        for change in UnitChange::ALL {
            let mut tx = as_superuser(&pool, &acme).await;
            settle_by_hand(&mut tx).await;
            let transfer = transfer_in(&mut tx, natal, jandu).await.unwrap();
            let place = Place {
                natal,
                jandu,
                transfer,
            };
            reach(&mut tx, from, place).await;
            let made = make(&mut tx, change, place).await;
            // Accepted as this change = accepted and recorded as its kind (the
            // same statement may be another change: a sold unit back in its
            // store is a sale's return, not a transfer's).
            let as_change = match made {
                Ok(()) => last_kind(&mut tx).await == change.movement_kind(),
                Err(error) => {
                    assert_eq!(code_of(&error), "SSUNT", "{from} {change:?}");
                    false
                }
            };
            assert_eq!(as_change, from.apply(change).is_ok(), "{from} {change:?}");
        }
    }
}

/// Lost in transit = written off by its own transfer's write-off: a write-off
/// of the origin that doesn't name the transfer is refused, even once the
/// transfer was completed with "lost".
#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_lost_in_transit_is_written_off_by_its_transfer(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &acme, "Natal", &[]).await;
    let jandu = store(&pool, &acme, "Janduís", &[]).await;
    let kaiak = variant(&pool, &acme, "Kaiak").await;
    receive(&pool, &acme, acme.owner, (natal, kaiak), &[code(1)]).await;
    let mut tx = as_superuser(&pool, &acme).await;
    settle_by_hand(&mut tx).await;
    let transfer = transfer_in(&mut tx, natal, jandu).await.unwrap();
    reach(
        &mut tx,
        UnitStatus::InTransit,
        Place {
            natal,
            jandu,
            transfer,
        },
    )
    .await;
    complete_without_settling(&mut tx, transfer, "lost")
        .await
        .unwrap();
    let manual = write_off_in(&mut tx, natal).await.unwrap();
    let sql = unit_update(&format!(
        "status = 'written_off', store_id = '{natal}', write_off_id = '{manual}'"
    ));
    assert_eq!(code_of(&run(&mut tx, &sql).await.unwrap_err()), "SSUNT");
}

/// Behind the receive policy (which hides units of completed transfers from
/// the app role), the guard itself refuses a receipt into a completed
/// transfer, whoever writes.
#[sqlx::test(migrations = "../../../migrations")]
async fn nothing_is_received_once_the_transfer_is_completed(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &acme, "Natal", &[]).await;
    let jandu = store(&pool, &acme, "Janduís", &[]).await;
    let kaiak = variant(&pool, &acme, "Kaiak").await;
    receive(&pool, &acme, acme.owner, (natal, kaiak), &[code(1)]).await;
    let mut tx = as_superuser(&pool, &acme).await;
    settle_by_hand(&mut tx).await;
    let transfer = transfer_in(&mut tx, natal, jandu).await.unwrap();
    let place = Place {
        natal,
        jandu,
        transfer,
    };
    reach(&mut tx, UnitStatus::InTransit, place).await;
    complete_without_settling(&mut tx, transfer, "return")
        .await
        .unwrap();
    let sql = unit_update(&format!("status = 'in_stock', store_id = '{jandu}'"));
    assert_eq!(code_of(&run(&mut tx, &sql).await.unwrap_err()), "SSUNT");
}

fn unit_update(set: &str) -> String {
    format!("UPDATE units SET {set} WHERE code = '{}'", code(1))
}

/// Brings the unit from in stock (Natal) to `status`.
async fn reach(tx: &mut Tx, status: UnitStatus, place: Place) {
    let sql = match status {
        UnitStatus::InStock => return,
        UnitStatus::Sold => sell_sql(&code(1), sale_in(tx, place.natal).await.unwrap()),
        UnitStatus::InTransit => send_sql(&code(1), place.transfer),
        UnitStatus::WrittenOff => {
            let write_off = write_off_in(tx, place.natal).await.unwrap();
            unit_update(&format!(
                "status = 'written_off', write_off_id = '{write_off}'"
            ))
        }
    };
    run(tx, &sql).await.unwrap();
}

/// Prepares `change`'s context, then makes it with the statement the API
/// (or the completion / closing trigger) uses.
async fn make(tx: &mut Tx, change: UnitChange, place: Place) -> Result<(), sqlx::Error> {
    let sql = match change {
        UnitChange::Sell => sell_sql(&code(1), sale_in(tx, place.natal).await?),
        UnitChange::WriteOff => {
            let write_off = write_off_in(tx, place.natal).await?;
            unit_update(&format!(
                "status = 'written_off', write_off_id = '{write_off}'"
            ))
        }
        UnitChange::Send => {
            let other = transfer_in(tx, place.natal, place.jandu).await?;
            send_sql(&code(1), other)
        }
        UnitChange::Receive => unit_update(&format!(
            "status = 'in_stock', store_id = '{}'",
            place.jandu
        )),
        UnitChange::ReturnToOrigin => {
            complete_without_settling(tx, place.transfer, "return").await?;
            unit_update(&format!(
                "status = 'in_stock', store_id = '{}'",
                place.natal
            ))
        }
        UnitChange::LoseInTransit => {
            complete_without_settling(tx, place.transfer, "lost").await?;
            let write_off = transfer_loss(tx, place).await?;
            unit_update(&format!(
                "status = 'written_off', store_id = '{}', write_off_id = '{write_off}'",
                place.natal
            ))
        }
        // A sale's return needs its sale cancelled first (0022).
        UnitChange::ReturnSale => return return_sale(tx, &code(1)).await,
        UnitChange::MoveByCount => {
            let count = closed_count_with_scan(tx, place.jandu).await?;
            unit_update(&format!(
                "store_id = '{}', count_id = '{count}'",
                place.jandu
            ))
        }
    };
    run(tx, &sql).await
}

/// A completion or a closing would move the unit itself; the test makes
/// each change by hand, so those triggers are off (in this transaction
/// only, before anything queues deferred checks on the tables).
async fn settle_by_hand(tx: &mut Tx) {
    run(tx, "ALTER TABLE transfers DISABLE TRIGGER transfers_settle")
        .await
        .unwrap();
    run(
        tx,
        "ALTER TABLE stock_counts DISABLE TRIGGER stock_counts_b_settle",
    )
    .await
    .unwrap();
}

async fn complete_without_settling(
    tx: &mut Tx,
    transfer: Uuid,
    how: &str,
) -> Result<(), sqlx::Error> {
    let sql = format!(
        "UPDATE transfers SET status = 'completed', missing_resolution = '{how}' WHERE id = '{transfer}'"
    );
    run(tx, &sql).await
}

async fn transfer_loss(tx: &mut Tx, place: Place) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    let sql = format!(
        "INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, transfer_id)
         VALUES ('{id}', current_tenant_id(), '{}', uuidv7(), 'lost', '{}')",
        place.natal, place.transfer
    );
    run(tx, &sql).await.map(|()| id)
}

/// A count of `store` that scanned the unit and closed with bring_here.
async fn closed_count_with_scan(tx: &mut Tx, store: Uuid) -> Result<Uuid, sqlx::Error> {
    let count = count_in(tx, store).await?;
    run(tx, &scan_sql(count, store, &code(1))).await?;
    let close = format!(
        "UPDATE stock_counts SET status = 'closed', missing_resolution = 'keep', bring_here = true
         WHERE id = '{count}'"
    );
    run(tx, &close).await.map(|()| count)
}

async fn last_kind(tx: &mut Tx) -> String {
    let (kind,): (String,) = sqlx::query_as(
        "SELECT m.kind FROM unit_movements m JOIN units u ON u.id = m.unit_id
         WHERE u.code = $1 ORDER BY m.id DESC LIMIT 1",
    )
    .bind(code(1))
    .fetch_one(&mut **tx)
    .await
    .unwrap();
    kind
}
