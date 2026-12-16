//! Migration 0027: a paid link makes its sale, whole and at its own prices,
//! or turns paid with why. One test per thing a sale refuses: the money is
//! in, so confirming never fails because of one.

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

/// Confirms `id` as the seller at `T0` + `at` and commits: its standing.
async fn confirmed(
    pool: &PgPool,
    shop: &LinkShop,
    (id, at): (Uuid, &str),
) -> (String, Option<String>, Option<String>) {
    done(pool, shop, &settle_sql(id, &after(at))).await;
    let mut tx = as_actor(pool, &shop.acme, shop.seller).await;
    standing(&mut tx, id).await
}

fn sold() -> (String, Option<String>, Option<String>) {
    ("sold".to_owned(), None, None)
}

fn unsold(reason: &str, detail: String) -> (String, Option<String>, Option<String>) {
    ("paid".to_owned(), Some(reason.to_owned()), Some(detail))
}

fn unit_gone(n: u16, why: &str) -> (String, Option<String>, Option<String>) {
    unsold(
        "unit_unavailable",
        format!("unit {} can't be sold: {why}", code(n)),
    )
}

/// What a paid link leaves: nothing sold, no sale.
async fn nothing_was_sold(pool: &PgPool, shop: &LinkShop, n: u16) {
    let mut tx = as_superuser(pool, &shop.acme).await;
    let by_links = "SELECT count(*) FROM sale_payments WHERE payment_link_id IS NOT NULL";
    assert_eq!(count(&mut tx, by_links).await, 0);
    let there = format!(
        "SELECT count(*) FROM units WHERE code = '{}' AND status = 'in_stock'",
        code(n)
    );
    assert_eq!(count(&mut tx, &there).await, 1, "the other unit stays");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_confirmed_link_makes_the_whole_sale(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let bia = customer(&pool, &shop).await;
    let id = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sql = link_sql(id, shop.natal, 2, T0)
        .replace("description,", "description, customer_id, note,")
        .replace("'Kaiak',", &format!("'Kaiak', '{bia}', 'Entregar',"))
        .replace("2000,\n                 0, 2000", "2000, 150, 1850");
    run(&mut tx, &sql).await.unwrap();
    for (n, cents) in [(1, "1300"), (2, "700")] {
        let unit = unit_sql(id, shop.natal, &code(n)).replace("1000", cents);
        run(&mut tx, &unit).await.unwrap();
    }
    tx.commit().await.unwrap();
    // A price changed meanwhile: the link's stands.
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    run(&mut tx, "UPDATE variants SET sale_price_cents = 99999")
        .await
        .unwrap();
    run(&mut tx, &settle_sql(id, &after("5 hours")))
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let mut tx = as_superuser(&pool, &shop.acme).await;
    for (sql, rows) in [
        (
            format!(
                "SELECT count(*) FROM sales s JOIN payment_links l ON l.sale_id = s.id
                 WHERE l.id = '{id}' AND l.status = 'sold' AND l.decided_at = {at}
                   AND s.sold_at = {at} AND s.store_id = '{}' AND s.customer_id = '{bia}'
                   AND s.note = 'Entregar' AND s.created_by = '{}' AND s.status = 'completed'
                   AND (s.subtotal_cents, s.discount_cents, s.total_cents) = (2000, 150, 1850)",
                shop.natal,
                shop.acme.owner,
                at = after("5 hours")
            ),
            1,
        ),
        (
            format!(
                "SELECT count(*) FROM sale_lines WHERE unit_cost_cents = 500 AND state = 'sold'
                 AND (code, unit_price_cents) IN (('{}', 1300), ('{}', 700))",
                code(1),
                code(2)
            ),
            2,
        ),
        (
            format!(
                "SELECT count(*) FROM sale_payments WHERE payment_link_id = '{id}'
                 AND method = 'pix' AND amount_cents = 1850 AND charge_id IS NULL"
            ),
            1,
        ),
        (
            format!(
                "SELECT count(*) FROM unit_movements m JOIN payment_links l ON l.sale_id = m.reference_id
                 WHERE m.kind = 'sold' AND m.by_user = '{}' AND m.reference_kind = 'sale'",
                shop.acme.owner
            ),
            2,
        ),
        ("SELECT count(*) FROM sale_payments".to_owned(), 1),
    ] {
        assert_eq!(count(&mut tx, &sql).await, rows, "{sql}");
    }
}

/// The customer paid before the deadline: the sale is dated by it.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_late_confirmation_sells_units_still_there(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let id = link(&pool, &shop, &[1]).await;
    assert_eq!(confirmed(&pool, &shop, (id, "30 days")).await, sold());
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let dated = format!(
        "SELECT count(*) FROM sales s JOIN payment_links l ON l.sale_id = s.id
         WHERE s.sold_at = l.expires_at AND l.decided_at = {}",
        after("30 days")
    );
    assert_eq!(count(&mut tx, &dated).await, 1);
}

/// The unit's next link lapsed as well before this confirmation: at the
/// real instant nothing reserves it, though at the sale's date it did.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_link_that_lapsed_in_between_stops_nothing(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let first = link(&pool, &shop, &[1]).await;
    link_at(&pool, &shop, &[1], &after("2 days")).await;
    assert_eq!(confirmed(&pool, &shop, (first, "10 days")).await, sold());
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_resold_after_the_deadline_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let id = link(&pool, &shop, &[1, 2]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    sell_fully(&mut tx, shop.natal, &code(1)).await.unwrap();
    tx.commit().await.unwrap();
    let left = confirmed(&pool, &shop, (id, "2 days")).await;
    assert_eq!(left, unit_gone(1, "already sold"));
    nothing_was_sold(&pool, &shop, 2).await;
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_written_off_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let id = link(&pool, &shop, &[1, 2]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let write_off = write_off_in(&mut tx, shop.natal).await.unwrap();
    let sql = format!(
        "UPDATE units SET status = 'written_off', write_off_id = '{write_off}' WHERE code = '{}'",
        code(1)
    );
    run(&mut tx, &sql).await.unwrap();
    tx.commit().await.unwrap();
    let left = confirmed(&pool, &shop, (id, "2 days")).await;
    assert_eq!(left, unit_gone(1, "already written off"));
    nothing_was_sold(&pool, &shop, 2).await;
}

/// In transit, then received where the seller can't see it: row security
/// hides the unit instead of refusing it.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_sent_away_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 3).await;
    let first = link(&pool, &shop, &[1, 2]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let transfer = transfer_in(&mut tx, shop.natal, shop.jandu).await.unwrap();
    run(&mut tx, &send_sql(&code(1), transfer)).await.unwrap();
    tx.commit().await.unwrap();
    let left = confirmed(&pool, &shop, (first, "2 days")).await;
    assert_eq!(left, unit_gone(1, "in transit between stores"));

    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let receive = format!(
        "UPDATE units SET status = 'in_stock', store_id = '{}' WHERE code = '{}'",
        shop.jandu,
        code(1)
    );
    run(&mut tx, &receive).await.unwrap();
    tx.commit().await.unwrap();
    let again = sell_again_sql(first, &after("3 days"));
    done(&pool, &shop, &again).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let there = unit_gone(1, "in another store");
    assert_eq!(standing(&mut tx, first).await, there);
    // Who sees both stores, or bypasses row security, gets the same answer.
    let mut tx = as_superuser(&pool, &shop.acme).await;
    run(&mut tx, &again).await.unwrap();
    assert_eq!(standing(&mut tx, first).await, there);
    nothing_was_sold(&pool, &shop, 2).await;
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_unit_another_link_reserves_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let first = link(&pool, &shop, &[1, 2]).await;
    let second = link_at(&pool, &shop, &[1], &after("2 days")).await;
    let left = confirmed(&pool, &shop, (first, "60 hours")).await;
    let why = "reserved by a payment link until 2020-03-13T12:10:00Z";
    assert_eq!(left, unit_gone(1, why));
    nothing_was_sold(&pool, &shop, 2).await;
    // Once that one is given up, the sale can be made.
    done(&pool, &shop, &give_up_sql(second)).await;
    done(&pool, &shop, &sell_again_sql(first, &after("61 hours"))).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(standing(&mut tx, first).await, sold());
}

/// Lots never change, and one expiring before the link isn't reserved:
/// only a hand in the database gets here.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_expired_lot_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let id = link(&pool, &shop, &[1]).await;
    sqlx::query("UPDATE lots SET expires_on = '2020-03-09'")
        .execute(&pool)
        .await
        .unwrap();
    let left = confirmed(&pool, &shop, (id, "1 hour")).await;
    assert_eq!(left, unit_gone(1, "expired on 2020-03-09"));
    nothing_was_sold(&pool, &shop, 1).await;
}

#[sqlx::test(migrations = "../../../migrations")]
async fn an_archived_customer_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let bia = customer(&pool, &shop).await;
    let id = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sql = link_sql(id, shop.natal, 1, T0)
        .replace("description,", "description, customer_id,")
        .replace("'Kaiak',", &format!("'Kaiak', '{bia}',"));
    run(&mut tx, &sql).await.unwrap();
    run(&mut tx, &unit_sql(id, shop.natal, &code(1)))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let set =
        |archived: bool| format!("UPDATE customers SET archived = {archived} WHERE id = '{bia}'");
    done(&pool, &shop, &set(true)).await;
    let why = format!("customer {bia} is archived; unarchive them to sell to them");
    assert_eq!(
        confirmed(&pool, &shop, (id, "1 hour")).await,
        unsold("customer_archived", why)
    );
    nothing_was_sold(&pool, &shop, 1).await;
    done(&pool, &shop, &set(false)).await;
    done(&pool, &shop, &sell_again_sql(id, &after("2 hours"))).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(standing(&mut tx, id).await, sold());
}

/// A store is archived only once empty: its link's units left first.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_archived_store_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let id = link(&pool, &shop, &[1]).await;
    let archive = format!(
        "UPDATE stores SET archived = true WHERE id = '{}'",
        shop.natal
    );
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let early = run(&mut tx, &archive).await.unwrap_err();
    assert_eq!(code_of(&early), "SSSTA", "its units are still in stock");
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let write_off = write_off_in(&mut tx, shop.natal).await.unwrap();
    let lost = format!("UPDATE units SET status = 'written_off', write_off_id = '{write_off}'");
    run(&mut tx, &lost).await.unwrap();
    run(&mut tx, &archive).await.unwrap();
    tx.commit().await.unwrap();
    let left = confirmed(&pool, &shop, (id, "2 days")).await;
    assert_eq!(left, unit_gone(1, "already written off"));
}

/// Whatever else a sale refuses, at once or only at commit, lands in paid:
/// a rule added later, here by hand.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_refusal_nobody_foresaw_leaves_it_paid(pool: PgPool) {
    let shop = link_shop(&pool, 3).await;
    for (n, state, reason, deferred) in [
        (1, "SSSTA", "refused", ""),
        (2, "SSSUM", "refused", "DEFERRABLE INITIALLY DEFERRED"),
        (
            3,
            "SSUNT",
            "unit_unavailable",
            "DEFERRABLE INITIALLY DEFERRED",
        ),
    ] {
        let id = link(&pool, &shop, &[n]).await;
        for sql in [
            format!(
                "CREATE OR REPLACE FUNCTION later_rule() RETURNS trigger LANGUAGE plpgsql AS $$
                 BEGIN RAISE EXCEPTION 'not today' USING ERRCODE = '{state}'; END $$"
            ),
            format!(
                "CREATE CONSTRAINT TRIGGER later_rule AFTER INSERT ON sales {deferred}
                 FOR EACH ROW EXECUTE FUNCTION later_rule()"
            ),
        ] {
            sqlx::query(sqlx::AssertSqlSafe(sql))
                .execute(&pool)
                .await
                .unwrap();
        }
        let left = confirmed(&pool, &shop, (id, "1 hour")).await;
        assert_eq!(left, unsold(reason, "not today".to_owned()), "{state}");
        nothing_was_sold(&pool, &shop, n).await;
        sqlx::query("DROP TRIGGER later_rule ON sales")
            .execute(&pool)
            .await
            .unwrap();
    }
}

/// Given up, then paid after all: she decides. The sale, tried again, works
/// once; refunding is final.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_given_up_link_turns_paid_and_waits_for_her(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    for n in [1, 2] {
        let id = link(&pool, &shop, &[n]).await;
        done(&pool, &shop, &give_up_sql(id)).await;
        let given_up = unsold(
            "given_up",
            "it was given up before its payment was confirmed".to_owned(),
        );
        for at in ["2 hours", "3 hours"] {
            assert_eq!(
                confirmed(&pool, &shop, (id, at)).await,
                given_up,
                "again: no change"
            );
        }
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let decided = format!(
            "SELECT count(*) FROM payment_links WHERE id = '{id}' AND decided_at = {}",
            after("2 hours")
        );
        assert_eq!(count(&mut tx, &decided).await, 1);
        if n == 1 {
            let again = sell_again_sql(id, &after("4 hours"));
            done(&pool, &shop, &again).await;
            done(&pool, &shop, &again).await;
            assert_eq!(confirmed(&pool, &shop, (id, "5 hours")).await, sold());
            let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
            assert_eq!(
                count(&mut tx, "SELECT count(*) FROM sales").await,
                1,
                "once"
            );
            continue;
        }
        done(&pool, &shop, &refund_sql(id)).await;
        for sql in [settle_sql(id, T0), sell_again_sql(id, T0)] {
            let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
            let refused = run(&mut tx, &sql).await.unwrap_err();
            assert_eq!(code_of(&refused), "SSLNK", "{sql}");
            assert!(
                refused.to_string().contains("it was already refunded"),
                "{refused}"
            );
        }
    }
    let waiting = link_at(&pool, &shop, &[2], &after("5 days")).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let early = run(&mut tx, &sell_again_sql(waiting, T0))
        .await
        .unwrap_err();
    let says = format!("payment link {waiting} can't be sold: it was never confirmed as paid");
    assert!(early.to_string().contains(&says), "{early}");
}

/// InfinitePay's notice (a later slice) settles through the same function,
/// with its facts; several in one transaction don't disturb each other.
#[sqlx::test(migrations = "../../../migrations")]
async fn infinitepays_facts_are_kept(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let [first, second] = [
        link(&pool, &shop, &[1]).await,
        link(&pool, &shop, &[2]).await,
    ];
    let mut tx = as_superuser(&pool, &shop.acme).await;
    for id in [first, second] {
        let sql = format!(
            "SELECT sales_settle_payment_link('{id}', {T0}, 'infinitepay', 'credit_card', 1090,
                                              3::smallint, 'inv-1', 'nsu-1', 'https://recibo.test/1')"
        );
        run(&mut tx, &sql).await.unwrap();
    }
    tx.commit().await.unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let kept =
        "SELECT count(*) FROM payment_links l JOIN sale_payments p ON p.payment_link_id = l.id
                WHERE l.status = 'sold' AND l.confirmed_by = 'infinitepay' AND l.paid_cents = 1090
                  AND l.installments = 3 AND l.slug = 'inv-1' AND l.transaction_nsu = 'nsu-1'
                  AND l.receipt_url = 'https://recibo.test/1' AND p.method = 'credit_card'
                  AND p.amount_cents = 1000";
    assert_eq!(count(&mut tx, kept).await, 2);
}
