//! Migration 0036 (old debts), tried directly against the database: the
//! cards it takes are those sales-domain takes, on generated cases; one live
//! debt per customer and store; voided once, only while unsettled; nothing
//! else changes; and each store's people see their own.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::calendar_date;
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sales_domain::{OldDebt, OldDebtLineKind, RawOldDebt, RawOldDebtLine};
use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/fiado.rs"]
mod fiado;
#[path = "support/old_debts.rs"]
mod old_debts;

use fiado::*;
use old_debts::*;
use support::*;

/// 23:30 on February 28, 2028 in America/Fortaleza, already the 29th in UTC.
const LATE_EVENING: &str = "2028-02-29 02:30:00+00";
/// Noon on a leap day: 5 years later is February 28.
const LEAP_DAY: &str = "2028-02-29 15:00:00+00";

fn days(days: &'static [&'static str]) -> impl Strategy<Value = &'static str> {
    proptest::sample::select(days)
}

fn generated_card(store: Uuid) -> impl Strategy<Value = Card> {
    let line = (
        proptest::sample::select(&["purchase", "payment"][..]),
        1i64..=40,
        proptest::option::of(days(&[
            "1999-12-31",
            "2000-01-01",
            "2028-02-27",
            "2028-02-28",
        ])),
    );
    let as_of = days(&[
        "1999-12-31",
        "2000-01-01",
        "2028-02-28",
        "2028-02-28",
        "2028-02-28",
        "2028-02-29",
        "2028-03-01",
    ]);
    let due_on = proptest::option::of(days(&[
        "1999-12-31",
        "2000-01-01",
        "2028-03-10",
        "2033-02-28",
        "2033-03-01",
    ]));
    let recorded = proptest::sample::select(&[LATE_EVENING, LEAP_DAY][..]);
    let lines = proptest::collection::vec(line, 0..4);
    let off_by = proptest::sample::select(&[0i64, 0, 0, 1, -1][..]);
    (0i64..=60, lines, off_by, as_of, due_on, recorded).prop_map(
        move |(opening, lines, off_by, as_of, due_on, recorded_at)| {
            let sum: i64 = lines
                .iter()
                .map(|(kind, cents, _)| if *kind == "purchase" { *cents } else { -cents })
                .sum();
            Card {
                store,
                opening,
                amount: opening + sum + off_by,
                as_of: as_of.to_owned(),
                due_on: due_on.map(str::to_owned),
                recorded_at: recorded_at.to_owned(),
                lines,
            }
        },
    )
}

/// What sales-domain says of the card.
fn rust_takes(card: &Card) -> bool {
    let today = match card.recorded_at.as_str() {
        LATE_EVENING => "2028-02-28",
        _ => "2028-02-29",
    };
    let lines = card.lines.iter().map(|(kind, cents, on)| RawOldDebtLine {
        kind,
        amount_cents: *cents,
        happened_on: *on,
        description: None,
    });
    let raw = RawOldDebt {
        opening_cents: card.opening,
        amount_cents: card.amount,
        as_of: &card.as_of,
        due_on: card.due_on.as_deref(),
        note: None,
        lines: lines.collect(),
    };
    OldDebt::parse(&raw)
        .and_then(|debt| debt.recorded_on(calendar_date::parse(today).unwrap()))
        .is_ok()
}

#[sqlx::test(migrations = "../../../migrations")]
async fn rust_and_sql_take_the_same_cards(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let mut runner = TestRunner::deterministic();
    let cards = generated_card(shop.natal);
    let mut taken = 0;
    for _ in 0..600 {
        let card = cards.new_tree(&mut runner).unwrap().current();
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let written = async {
            card.write(&mut tx, shop.customer).await?;
            // The deferred checks, without the commit.
            run(&mut tx, "SET CONSTRAINTS ALL IMMEDIATE").await
        };
        let sql = written.await;
        let rust = rust_takes(&card);
        let shown = format!(
            "{} + {:?} = {} on {}, due {:?}, at {}: {sql:?}",
            card.opening, card.lines, card.amount, card.as_of, card.due_on, card.recorded_at
        );
        assert_eq!(rust, sql.is_ok(), "{shown}");
        if let Err(refused) = &sql {
            let code = code_of(refused);
            assert!(
                [CHECK_VIOLATION, "SSSUM"].contains(&code.as_str()),
                "{shown}"
            );
        }
        taken += i32::from(rust);
    }
    assert!(
        (60..540).contains(&taken),
        "both answers were tried: {taken}"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_card_takes_300_lines_of_two_kinds_with_short_descriptions(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let full = owed(shop.natal, 5).with_lines(vec![("purchase", 1, None); 300]);
    let full = Card {
        amount: 305,
        ..full
    };
    full.record(&pool, &shop, shop.acme.owner).await.unwrap();
    let full = Card {
        store: shop.jandu,
        amount: 306,
        lines: vec![("purchase", 1, None); 301],
        ..full
    };
    let refused = full.record(&pool, &shop, shop.acme.owner).await;
    assert_eq!(code_of(&refused.unwrap_err()), CHECK_VIOLATION);

    let kinds = [OldDebtLineKind::Purchase, OldDebtLineKind::Payment];
    assert_eq!(kinds.map(OldDebtLineKind::as_str), ["purchase", "payment"]);
    let long = "á".repeat(200);
    for (kind, description, fits) in [
        ("purchase", long.clone(), true),
        ("payment", format!("{long}á"), false),
        ("payment", "duas\nlinhas".to_owned(), false),
        ("refund", "x".to_owned(), false),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let card = owed(shop.jandu, 100);
        let debt = card.write(&mut tx, shop.customer).await.unwrap();
        let line = format!(
            "INSERT INTO old_debt_lines (tenant_id, old_debt_id, store_id, position, kind,
                                         amount_cents, description)
             VALUES (current_tenant_id(), '{debt}', '{}', 0, '{kind}', 1, '{description}')",
            shop.jandu
        );
        let written = run(&mut tx, &line).await;
        assert_eq!(written.is_ok(), fits, "{kind} {description}: {written:?}");
    }
}

/// Not even two lines that cancel out: the debt says how many it has.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_recorded_card_takes_no_more_lines(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let card = owed(shop.natal, 100);
    let debt = card.record(&pool, &shop, owner).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    for (position, kind) in ["purchase", "payment"].into_iter().enumerate() {
        run(&mut tx, &card_line_sql(debt, position, (kind, 50, None)))
            .await
            .unwrap();
    }
    let refused = tx.commit().await.unwrap_err();
    assert_eq!(code_of(&refused), "SSSUM");
    assert!(
        refused.to_string().contains("recorded with 0 lines, has 2"),
        "{refused}"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_customer_has_one_live_old_debt_per_store(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let natal = owed(shop.natal, 100);
    let first = natal.record(&pool, &shop, owner).await.unwrap();
    let second = natal.record(&pool, &shop, owner).await.unwrap_err();
    let db = second.as_database_error().unwrap();
    assert_eq!(db.constraint(), Some("old_debts_one_live_key"));
    let jandu = owed(shop.jandu, 100);
    jandu.record(&pool, &shop, owner).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    run(&mut tx, &void_sql(first)).await.unwrap();
    tx.commit().await.unwrap();
    natal.record(&pool, &shop, owner).await.unwrap();
}

/// Voided once, by whoever does it; never with something settled, not even
/// by the superuser.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_old_debt_is_voided_once_and_only_while_unsettled(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let voided = owed(shop.natal, 100);
    let voided = voided.record(&pool, &shop, owner).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    run(&mut tx, &void_sql(voided)).await.unwrap();
    tx.commit().await.unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let by = format!(
        "SELECT count(*) FROM old_debts WHERE id = '{voided}' AND voided_by = '{}'",
        shop.seller
    );
    assert_eq!(count(&mut tx, &by).await, 1);
    let again = run(&mut tx, &void_sql(voided)).await.unwrap_err();
    assert_eq!(code_of(&again), "SSSAL");
    assert!(again.to_string().contains("is already voided"), "{again}");

    let settled = owed(shop.natal, 100);
    let settled = settled.record(&pool, &shop, owner).await.unwrap();
    pay(&pool, &shop, shop.seller, 30).await.unwrap();
    for sql in [
        void_sql(settled),
        format!("UPDATE old_debts SET amount_cents = 1 WHERE id = '{settled}'"),
    ] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        assert_eq!(code_of(&run(&mut tx, &sql).await.unwrap_err()), "SSSAL");
    }
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    let refused = run(&mut tx, &void_sql(settled)).await.unwrap_err();
    assert!(
        refused
            .to_string()
            .contains("can't be voided: payments already settled 30 cents of it"),
        "{refused}"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_only_records_and_voids(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let card = owed(shop.natal, 100).with_lines(vec![("purchase", 50, None)]);
    let card = Card {
        amount: 150,
        ..card
    };
    card.record(&pool, &shop, owner).await.unwrap();
    let paid = pay(&pool, &shop, owner, 10).await.unwrap();
    for sql in [
        "UPDATE old_debts SET amount_cents = 1".to_owned(),
        "UPDATE old_debts SET as_of = '2026-01-01'".to_owned(),
        "UPDATE old_debts SET due_on = NULL".to_owned(),
        format!("UPDATE old_debts SET voided_by = '{owner}'"),
        "DELETE FROM old_debts".to_owned(),
        "UPDATE old_debt_lines SET amount_cents = 1".to_owned(),
        "DELETE FROM old_debt_lines".to_owned(),
        "UPDATE old_debt_allocations SET amount_cents = 1".to_owned(),
        "DELETE FROM old_debt_allocations".to_owned(),
        format!(
            "INSERT INTO old_debt_allocations (tenant_id, customer_payment_id, customer_id,
                                               old_debt_id, store_id, amount_cents)
             SELECT tenant_id, '{paid}', customer_id, id, store_id, 1 FROM old_debts"
        ),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, owner).await;
        let refused = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code_of(&refused), PERMISSION_DENIED, "{sql}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn an_archived_customer_gets_no_old_debt(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let archive = format!(
        "UPDATE customers SET archived = true WHERE id = '{}'",
        shop.customer
    );
    run(&mut tx, &archive).await.unwrap();
    tx.commit().await.unwrap();
    let card = owed(shop.natal, 100);
    let refused = card.record(&pool, &shop, shop.acme.owner).await;
    assert_eq!(code_of(&refused.unwrap_err()), "SSCUS");
}

/// The Natal seller neither sees nor touches what is owed in Janduís; nor
/// does another company see anything.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_old_debt_is_seen_from_its_store(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let card = owed(shop.jandu, 100).with_lines(vec![("purchase", 50, None)]);
    let card = Card {
        amount: 150,
        ..card
    };
    let debt = card.record(&pool, &shop, owner).await.unwrap();
    pay_in(&pool, &shop, (owner, shop.natal), 40).await.unwrap();
    let other = company(&pool, "other@bare.test").await;
    for table in ["old_debts", "old_debt_lines", "old_debt_allocations"] {
        let sql = format!("SELECT count(*) FROM {table}");
        for (acme, actor, seen) in [
            (&shop.acme, owner, 1),
            (&shop.acme, shop.seller, 0),
            (&other, other.owner, 0),
        ] {
            let mut tx = as_actor(&pool, acme, actor).await;
            assert_eq!(count(&mut tx, &sql).await, seen, "{table}");
        }
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    run(&mut tx, &void_sql(debt)).await.unwrap(); // reaches no row
    tx.commit().await.unwrap();
    let refused = owed(shop.jandu, 100)
        .record(&pool, &shop, shop.seller)
        .await
        .unwrap_err();
    assert_eq!(code_of(&refused), PERMISSION_DENIED, "{refused}");
}
