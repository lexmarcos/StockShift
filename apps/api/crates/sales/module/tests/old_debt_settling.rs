//! Migration 0036: what customer payments settle of old debts. They come
//! before every installment, in the order of `sales_domain::SettlingOrder`,
//! within the receiver's stores and only once they existed; both kinds of
//! allocation add up to the payment; and a database that already has
//! payments goes on from where it was.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::Money;
use sales_domain::{DueOrder, SettlingOrder, allocate};
use sqlx::PgPool;
use time::{Date, OffsetDateTime};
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

/// Last migration without old debts.
const BEFORE_OLD_DEBTS: i64 = 35;

/// Everything open of the customer in the order Rust settles it, with what
/// is owed on each.
async fn in_settling_order(tx: &mut Tx) -> Vec<(SettlingOrder, i64)> {
    let debts: Vec<(Date, Uuid, i64)> =
        sqlx::query_as("SELECT as_of, id, amount_cents FROM old_debts")
            .fetch_all(&mut **tx)
            .await
            .unwrap();
    let installments: Vec<(Date, OffsetDateTime, Uuid, i16, i64)> = sqlx::query_as(
        "SELECT i.due_on, s.sold_at, i.sale_id, i.number, i.amount_cents
         FROM sale_installments i JOIN sales s ON s.id = i.sale_id",
    )
    .fetch_all(&mut **tx)
    .await
    .unwrap();
    let debts = debts.into_iter().map(|(as_of, id, cents)| {
        let debt = id.as_u128();
        (SettlingOrder::OldDebt { as_of, debt }, cents)
    });
    let installments = installments
        .into_iter()
        .map(|(due_on, sold_at, sale, number, cents)| {
            let order = DueOrder {
                due_on,
                sold_at,
                sale: sale.as_u128(),
                number: u8::try_from(number).unwrap(),
            };
            (SettlingOrder::Installment(order), cents)
        });
    let mut rows: Vec<_> = installments.chain(debts).collect();
    rows.sort();
    rows
}

/// Three old debts (two of the same day) and two sales, one of them due
/// long before the debts' days: every amount settles what `allocate` says.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_database_settles_old_debts_then_installments(pool: PgPool) {
    let shop = fiado_shop(&pool, 2).await;
    let owner = shop.acme.owner;
    let mossoro = store(&pool, &shop.acme, "Mossoró", &[]).await;
    for (n, terms) in [(1, (300, 3, "2026-12-10")), (2, (200, 1, "2026-12-11"))] {
        let unit = code(n);
        let sale = FiadoSale::new(&shop, &unit, terms);
        sale.commit(&pool, shop.seller).await.unwrap();
    }
    for (store, cents, as_of) in [
        (shop.natal, 70, "2026-12-09"),
        (shop.jandu, 50, "2026-12-09"),
        (mossoro, 90, "2026-11-01"),
    ] {
        let card = owed(store, cents).true_on(as_of);
        card.record(&pool, &shop, owner).await.unwrap();
    }
    for amount in [1, 90, 91, 200, 210, 211, 400, 710] {
        let mut tx = as_actor(&pool, &shop.acme, owner).await;
        let rows = in_settling_order(&mut tx).await;
        let money: Vec<Money> = rows
            .iter()
            .map(|(_, cents)| Money::from_cents(*cents).unwrap())
            .collect();
        let shares = allocate(Money::from_cents(amount).unwrap(), &money).unwrap();
        let (mut debts, mut installments) = (Vec::new(), Vec::new());
        for ((order, _), share) in rows.iter().zip(&shares).filter(|(_, s)| s.cents() > 0) {
            match order {
                SettlingOrder::OldDebt { debt, .. } => {
                    debts.push((Uuid::from_u128(*debt), share.cents()));
                }
                SettlingOrder::Installment(due) => installments.push((
                    Uuid::from_u128(due.sale),
                    i16::from(due.number),
                    share.cents(),
                )),
            }
        }
        let paid = Uuid::now_v7();
        run(&mut tx, &customer_payment_sql(&shop, paid, amount))
            .await
            .unwrap();
        run(&mut tx, "SET CONSTRAINTS ALL IMMEDIATE").await.unwrap();
        assert_eq!(settled_debts(&mut tx, paid).await, debts, "{amount}");
        assert_eq!(allocations(&mut tx, paid).await, installments, "{amount}");
    }
}

/// Janduís' debt is neither counted nor settled by a Natal seller; what is
/// left of a debt goes on being settled first.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_settles_only_old_debts_its_receiver_reaches(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let jandu = owed(shop.jandu, 400).true_on("2026-01-01");
    let jandu = jandu.record(&pool, &shop, owner).await.unwrap();
    let natal = owed(shop.natal, 300);
    let natal = natal.record(&pool, &shop, owner).await.unwrap();
    let unit = code(1);
    let sale = FiadoSale::new(&shop, &unit, (100, 1, "2027-01-15"));
    let sale = sale.commit(&pool, shop.seller).await.unwrap();
    let refused = pay(&pool, &shop, shop.seller, 401).await.unwrap_err();
    assert_eq!(
        refused.as_database_error().unwrap().message(),
        "a payment of 401 cents is more than the 400 cents the customer owes"
    );
    let first = pay(&pool, &shop, shop.seller, 250).await.unwrap();
    let rest = pay(&pool, &shop, shop.seller, 150).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    assert_eq!(settled_debts(&mut tx, first).await, [(natal, 250)]);
    assert_eq!(allocations(&mut tx, first).await, []);
    assert_eq!(settled_debts(&mut tx, rest).await, [(natal, 50)]);
    assert_eq!(allocations(&mut tx, rest).await, [(sale, 1, 100)]);
    tx.commit().await.unwrap();
    let owners = pay(&pool, &shop, owner, 400).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    assert_eq!(settled_debts(&mut tx, owners).await, [(jandu, 400)]);
}

/// Nobody pays a debt before it exists; void ones owe nothing.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_settles_old_debts_of_until_its_day(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let voided = owed(shop.natal, 999);
    let voided = voided.record(&pool, &shop, owner).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    run(&mut tx, &void_sql(voided)).await.unwrap();
    tx.commit().await.unwrap();
    let debt = owed(shop.natal, 100).true_on("2026-12-05");
    let debt = debt.record(&pool, &shop, owner).await.unwrap();
    let try_pay = async |cents: i64, on: &str| {
        let id = Uuid::now_v7();
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let sql = customer_payment_sql(&shop, id, cents)
            .replace("received_at)", "received_at, received_on)")
            .replace("now()", &format!("'{RECORDED_AT}', '{on}'"));
        run(&mut tx, &sql).await?;
        Ok::<_, sqlx::Error>(settled_debts(&mut tx, id).await)
    };
    assert_eq!(try_pay(100, "2026-12-05").await.unwrap(), [(debt, 100)]);
    for (cents, on, says) in [
        (
            1,
            "2026-12-04",
            "a payment of 1 cents on 2026-12-04 is more than the 0 cents owed of sales made \
             until then",
        ),
        (
            101,
            "2026-12-10",
            "a payment of 101 cents is more than the 100 cents the customer owes",
        ),
    ] {
        let refused = try_pay(cents, on).await.unwrap_err();
        assert_eq!(code_of(&refused), "SSPAY");
        assert_eq!(refused.as_database_error().unwrap().message(), says);
    }
}

/// Tried as the superuser, so only the deferred checks stand in the way.
#[sqlx::test(migrations = "../../../migrations")]
async fn what_payments_settle_of_old_debts_adds_up(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let card = owed(shop.natal, 200);
    card.record(&pool, &shop, owner).await.unwrap();
    let id = Uuid::now_v7();
    let resize = |table: &str, column: &str, cents: i64| {
        format!("UPDATE {table} SET amount_cents = {cents} WHERE {column} = '{id}'")
    };
    let allocated = |cents| resize("old_debt_allocations", "customer_payment_id", cents);
    let paid = |cents| resize("customer_payments", "id", cents);
    for (changes, says) in [
        (vec![allocated(199)], "settles 199 cents"),
        (
            vec![allocated(250), paid(250)],
            "is 200 cents but payments settle 250 cents",
        ),
    ] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        let pay = customer_payment_sql(&shop, id, 200);
        run(&mut tx, &pay).await.unwrap();
        for sql in changes {
            run(&mut tx, &sql).await.unwrap();
        }
        let refused = tx.commit().await.unwrap_err();
        assert_eq!(code_of(&refused), "SSSUM");
        assert!(refused.to_string().contains(says), "{refused}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_void_old_debt_takes_no_payment(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let owner = shop.acme.owner;
    let voided = owed(shop.natal, 200);
    let voided = voided.record(&pool, &shop, owner).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, owner).await;
    run(&mut tx, &void_sql(voided)).await.unwrap();
    tx.commit().await.unwrap();
    let live = owed(shop.natal, 200);
    live.record(&pool, &shop, owner).await.unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let id = Uuid::now_v7();
    let pay = customer_payment_sql(&shop, id, 100);
    run(&mut tx, &pay).await.unwrap();
    let moved = format!(
        "DELETE FROM old_debt_allocations WHERE customer_payment_id = '{id}';
         INSERT INTO old_debt_allocations (tenant_id, customer_payment_id, customer_id,
                                           old_debt_id, store_id, amount_cents)
         SELECT tenant_id, '{id}', customer_id, id, store_id, 100
         FROM old_debts WHERE id = '{voided}'"
    );
    for sql in moved.split(';') {
        run(&mut tx, sql).await.unwrap();
    }
    let refused = tx.commit().await.unwrap_err();
    assert_eq!(code_of(&refused), "SSSUM");
    assert!(refused.to_string().contains("is void"), "{refused}");
}

/// A payment that also settled an old debt: cancelling the sale refunds only
/// the sale's share.
#[sqlx::test(migrations = "../../../migrations")]
async fn cancelling_a_sale_leaves_what_went_to_the_old_debt(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    let card = owed(shop.natal, 200);
    let debt = card.record(&pool, &shop, shop.acme.owner).await.unwrap();
    let unit = code(1);
    let sale = FiadoSale::new(&shop, &unit, (600, 1, "2027-01-10"));
    let sale = sale.commit(&pool, shop.seller).await.unwrap();
    let paid = pay(&pool, &shop, shop.seller, 350).await.unwrap();
    for (refund, fits) in [(750, false), (550, true)] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        return_sale(&mut tx, &code(1)).await.unwrap();
        run(&mut tx, &refund_sql(&shop, sale, refund))
            .await
            .unwrap();
        assert_eq!(tx.commit().await.is_ok(), fits, "400 cash + 150 settled");
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(settled_debts(&mut tx, paid).await, [(debt, 200)]);
}

/// Production has payments already: they stay as they were, what they left
/// open is still owed, and an old debt recorded now is settled first.
#[sqlx::test(migrations = false)]
async fn a_database_with_payments_goes_on_from_where_it_was(pool: PgPool) {
    let migrator = sqlx::migrate!("../../../migrations");
    migrator.run_to(BEFORE_OLD_DEBTS, &pool).await.unwrap();
    let shop = fiado_shop(&pool, 1).await;
    let unit = code(1);
    let sale = FiadoSale::new(&shop, &unit, (600, 2, "2027-01-10"));
    let sale = sale.commit(&pool, shop.seller).await.unwrap();
    let before = pay(&pool, &shop, shop.seller, 100).await.unwrap();

    migrator.run(&pool).await.unwrap();

    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(allocations(&mut tx, before).await, [(sale, 1, 100)]);
    assert_eq!(settled_debts(&mut tx, before).await, []);
    tx.commit().await.unwrap();
    let refused = pay(&pool, &shop, shop.seller, 501).await.unwrap_err();
    assert!(refused.to_string().contains("the 500 cents"), "{refused}");
    let card = owed(shop.natal, 50);
    let debt = card.record(&pool, &shop, shop.acme.owner).await.unwrap();
    let after = pay(&pool, &shop, shop.seller, 300).await.unwrap();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(settled_debts(&mut tx, after).await, [(debt, 50)]);
    let rest = [(sale, 1, 200), (sale, 2, 50)];
    assert_eq!(allocations(&mut tx, after).await, rest);
}
