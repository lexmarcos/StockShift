//! Stock counts (migration 0017) hold for direct SQL as the app role: each
//! test tries to break one rule.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

struct Shop {
    acme: Company,
    natal: Uuid,
    jandu: Uuid,
    natal_op: Uuid,
    both_op: Uuid,
}

/// Units 1..=3 in Natal, 4..=5 in Janduís; one operator in Natal only,
/// one in both.
async fn shop(pool: &PgPool) -> Shop {
    let acme = company(pool, "ana@acme.test").await;
    let natal_op = member(pool, &acme, "stock_operator").await;
    let both_op = member(pool, &acme, "stock_operator").await;
    let natal = store(pool, &acme, "Natal", &[natal_op, both_op]).await;
    let jandu = store(pool, &acme, "Janduís", &[both_op]).await;
    let kaiak = variant(pool, &acme, "Kaiak").await;
    let codes = |range: std::ops::RangeInclusive<u16>| range.map(code).collect::<Vec<_>>();
    receive(pool, &acme, both_op, (natal, kaiak), &codes(1..=3)).await;
    receive(pool, &acme, both_op, (jandu, kaiak), &codes(4..=5)).await;
    Shop {
        acme,
        natal,
        jandu,
        natal_op,
        both_op,
    }
}

/// A committed count of Natal by `actor` that scanned `codes`.
async fn counted(pool: &PgPool, s: &Shop, actor: Uuid, codes: &[u16]) -> Uuid {
    let mut tx = as_actor(pool, &s.acme, actor).await;
    let id = count_in(&mut tx, s.natal).await.unwrap();
    for n in codes {
        run(&mut tx, &scan_sql(id, s.natal, &code(*n)))
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();
    id
}

fn close_sql(count: Uuid, missing: &str, bring_here: bool) -> String {
    format!(
        "UPDATE stock_counts SET status = 'closed', missing_resolution = '{missing}',
         bring_here = {bring_here} WHERE id = '{count}'"
    )
}

async fn place(pool: &PgPool, s: &Shop, n: u16) -> (String, Uuid) {
    let mut tx = as_actor(pool, &s.acme, s.acme.owner).await;
    sqlx::query_as("SELECT status, store_id FROM units WHERE code = $1")
        .bind(code(n))
        .fetch_one(&mut *tx)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../../migrations")]
async fn one_open_count_per_store_and_closed_counts_are_read_only(pool: PgPool) {
    let s = shop(&pool).await;
    let id = counted(&pool, &s, s.natal_op, &[1]).await;
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    assert_eq!(
        code_of(&count_in(&mut tx, s.natal).await.unwrap_err()),
        UNIQUE_VIOLATION
    );

    let mut tx = as_actor(&pool, &s.acme, s.natal_op).await;
    let unknown = run(&mut tx, &scan_sql(id, s.natal, "7K3QX9M"))
        .await
        .unwrap_err();
    assert_eq!(code_of(&unknown), FOREIGN_KEY_VIOLATION);
    let mut tx = as_actor(&pool, &s.acme, s.natal_op).await;
    run(&mut tx, &close_sql(id, "keep", false)).await.unwrap();
    tx.commit().await.unwrap();
    for sql in [
        scan_sql(id, s.natal, &code(2)),
        close_sql(id, "write_off", true),
    ] {
        let mut tx = as_actor(&pool, &s.acme, s.natal_op).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            "SSCNT",
            "{sql}"
        );
    }
    let attempts = [
        "UPDATE stock_count_lines SET place = 'found'".to_owned(),
        "DELETE FROM stock_count_scans".to_owned(),
        "DELETE FROM stock_counts".to_owned(),
        format!("UPDATE stock_counts SET note = 'x' WHERE id = '{id}'"),
        format!(
            "INSERT INTO stock_count_lines (tenant_id, count_id, store_id, code, unit_id, variant_id, lot_id, place)
             SELECT tenant_id, '{id}', store_id, code, id, variant_id, lot_id, 'found' FROM units"
        ),
    ];
    for sql in attempts {
        let mut tx = as_actor(&pool, &s.acme, s.acme.owner).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            PERMISSION_DENIED,
            "{sql}"
        );
    }
    // A store with an open count stays active; an archived one takes none.
    let empty = store(&pool, &s.acme, "Vazia", &[]).await;
    let mut tx = as_actor(&pool, &s.acme, s.acme.owner).await;
    count_in(&mut tx, empty).await.unwrap();
    let archive = format!("UPDATE stores SET archived = true WHERE id = '{empty}'");
    let refused = run(&mut tx, &archive).await.unwrap_err();
    assert_eq!(code_of(&refused), "SSSTA");
    assert!(refused.to_string().contains("open count"), "{refused}");
    drop(tx); // the test's pool is small: end each transaction once used
    let closed = store(&pool, &s.acme, "Fechada", &[]).await;
    let mut tx = as_actor(&pool, &s.acme, s.acme.owner).await;
    run(
        &mut tx,
        &format!("UPDATE stores SET archived = true WHERE id = '{closed}'"),
    )
    .await
    .unwrap();
    assert_eq!(
        code_of(&count_in(&mut tx, closed).await.unwrap_err()),
        "SSSTA"
    );
    drop(tx);

    // Another store's member can't see or scan into an open count: the scan
    // guard finds no open count it can see.
    let open = counted(&pool, &s, s.natal_op, &[]).await;
    let outsider = member(&pool, &s.acme, "stock_operator").await;
    let mut tx = as_actor(&pool, &s.acme, outsider).await;
    assert_eq!(count(&mut tx, "SELECT count(*) FROM stock_counts").await, 0);
    // Nor read its lines (or a closed one's) through the definer function.
    for counted in [open, id] {
        let lines = format!("SELECT count(*) FROM inventory_count_lines('{counted}')");
        assert_eq!(count(&mut tx, &lines).await, 0, "{counted}");
    }
    let mut natal = as_actor(&pool, &s.acme, s.natal_op).await;
    let lines = format!("SELECT count(*) FROM inventory_count_lines('{open}')");
    assert_eq!(count(&mut natal, &lines).await, 3, "its store's people do");
    let refused = run(&mut tx, &scan_sql(open, s.natal, &code(1)))
        .await
        .unwrap_err();
    assert_eq!(code_of(&refused), "SSCNT");
}

/// Bringing units here moves only what the closer can access: from a store
/// they can't, nothing moves, by the policy and not by Rust.
#[sqlx::test(migrations = "../../../migrations")]
async fn bring_here_moves_only_from_stores_the_closer_can_access(pool: PgPool) {
    let s = shop(&pool).await;
    let only_natal = counted(&pool, &s, s.natal_op, &[4]).await;
    let mut tx = as_actor(&pool, &s.acme, s.natal_op).await;
    run(&mut tx, &close_sql(only_natal, "keep", true))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(place(&pool, &s, 4).await, ("in_stock".to_owned(), s.jandu));

    // By hand: the Natal operator can't reach the Janduís unit; a Janduís
    // unit's owner-side move into a store without access is refused.
    let move_sql = |count: Uuid, store: Uuid| {
        format!(
            "UPDATE units SET store_id = '{store}', count_id = '{count}' WHERE code = '{}'",
            code(4)
        )
    };
    let mut tx = as_actor(&pool, &s.acme, s.natal_op).await;
    run(&mut tx, &move_sql(only_natal, s.natal)).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(
        place(&pool, &s, 4).await.1,
        s.jandu,
        "invisible to the update"
    );
    let jandu_only = member(&pool, &s.acme, "stock_operator").await;
    let mut tx = as_superuser(&pool, &s.acme).await;
    run(&mut tx, &format!(
        "INSERT INTO user_stores (tenant_id, user_id, store_id) VALUES (current_tenant_id(), '{jandu_only}', '{}')",
        s.jandu
    )).await.unwrap();
    tx.commit().await.unwrap();
    let mut tx = as_actor(&pool, &s.acme, jandu_only).await;
    // The guard can't even see a count of a store the actor can't access
    // (and the store policy would refuse the new row after it).
    let refused = run(&mut tx, &move_sql(only_natal, s.natal))
        .await
        .unwrap_err();
    assert_eq!(code_of(&refused), "SSUNT", "into a store without access");

    // With access to both, the closing moves it.
    let both = counted(&pool, &s, s.both_op, &[4]).await;
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    run(&mut tx, &close_sql(both, "keep", true)).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(place(&pool, &s, 4).await, ("in_stock".to_owned(), s.natal));

    // Once: back in Janduís by a count there, the first count can't move it
    // again, though its line and decision still say "bring here".
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    let back = count_in(&mut tx, s.jandu).await.unwrap();
    run(&mut tx, &scan_sql(back, s.jandu, &code(4)))
        .await
        .unwrap();
    run(&mut tx, &close_sql(back, "keep", true)).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(place(&pool, &s, 4).await.1, s.jandu);
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    let replay = run(&mut tx, &move_sql(both, s.natal)).await.unwrap_err();
    assert_eq!(code_of(&replay), "SSUNT", "a count moves a unit once");
}

/// A count moves or writes off only what its closing decided, once.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_count_changes_units_only_as_its_closing_decided(pool: PgPool) {
    let s = shop(&pool).await;
    let id = counted(&pool, &s, s.both_op, &[1, 5]).await;
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    let write_off = |count: Uuid, n: u16| {
        format!(
            "WITH w AS (INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, count_id)
                        VALUES (uuidv7(), current_tenant_id(), '{}', uuidv7(), 'lost', '{count}') RETURNING id)
             UPDATE units SET status = 'written_off', write_off_id = (SELECT id FROM w) WHERE code = '{}'",
            s.natal,
            code(n)
        )
    };
    let early = run(&mut tx, &write_off(id, 2)).await.unwrap_err();
    assert_eq!(code_of(&early), "SSUNT", "before closing");
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    run(&mut tx, &close_sql(id, "keep", false)).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(place(&pool, &s, 2).await.0, "in_stock", "kept");
    assert_eq!(place(&pool, &s, 5).await.1, s.jandu, "not brought");
    let refusals = [
        write_off(id, 2),
        format!(
            "UPDATE units SET store_id = '{}', count_id = '{id}' WHERE code = '{}'",
            s.natal,
            code(5)
        ),
    ];
    for sql in refusals {
        let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
        assert_eq!(
            code_of(&run(&mut tx, &sql).await.unwrap_err()),
            "SSUNT",
            "{sql}"
        );
    }

    // write_off: exactly the missing ones (2, 3), never the found one (1).
    let second = counted(&pool, &s, s.both_op, &[1]).await;
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    run(&mut tx, &close_sql(second, "write_off", false))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    for (n, status) in [(1, "in_stock"), (2, "written_off"), (3, "written_off")] {
        assert_eq!(
            place(&pool, &s, n).await,
            (status.to_owned(), s.natal),
            "unit {n}"
        );
    }
    let mut tx = as_actor(&pool, &s.acme, s.both_op).await;
    let found = run(&mut tx, &write_off(second, 1)).await.unwrap_err();
    assert_eq!(code_of(&found), "SSUNT", "a found unit isn't missing");
}

/// People's write-offs stop at 200 units; a count's has no such cap (a store
/// may miss more than 200 at once).
#[sqlx::test(migrations = "../../../migrations")]
async fn a_count_writes_off_more_than_200_missing_units(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let natal = store(&pool, &acme, "Natal", &[]).await;
    let kaiak = variant(&pool, &acme, "Kaiak").await;
    let codes: Vec<String> = (1..=201).map(code).collect();
    receive(&pool, &acme, acme.owner, (natal, kaiak), &codes).await;
    let mut tx = as_actor(&pool, &acme, acme.owner).await;
    let id = count_in(&mut tx, natal).await.unwrap();
    run(&mut tx, &close_sql(id, "write_off", false))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let mut tx = as_actor(&pool, &acme, acme.owner).await;
    let gone = "SELECT count(*) FROM units WHERE status = 'written_off'";
    assert_eq!(count(&mut tx, gone).await, 201);
}
