//! Migration 0026, tried directly against the database as the app role (or
//! the superuser where a rule binds every role): who sees a link, what
//! nobody can edit, what is written once, what must add up, and which units
//! can be reserved.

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

const ALL: &str = "SELECT count(*) FROM payment_links";
const URL: &str = "https://checkout.infinitepay.com.br/loja?lenc=1";

fn url_sql(link: Uuid, url: &str) -> String {
    format!("UPDATE payment_links SET url = '{url}' WHERE id = '{link}'")
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_link_is_seen_and_changed_only_from_its_store_and_company(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let globex = company(&pool, "eve@globex.test").await;
    let here = link(&pool, &shop, &[1]).await;
    receive(
        &pool,
        &shop.acme,
        shop.acme.owner,
        (shop.jandu, shop.variant),
        &[code(2)],
    )
    .await;
    let mut owner = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let there = link_in(&mut owner, shop.jandu, &[2], T0).await.unwrap();
    owner.commit().await.unwrap();

    let mut seller = as_actor(&pool, &shop.acme, shop.seller).await;
    let mut eve = as_actor(&pool, &globex, globex.owner).await;
    const UNITS: &str = "SELECT count(*) FROM payment_link_units";
    assert_eq!(count(&mut seller, ALL).await, 1, "only Natal's");
    assert_eq!(count(&mut seller, UNITS).await, 1);
    assert_eq!(count(&mut eve, ALL).await, 0, "another company's");
    assert_eq!(count(&mut eve, UNITS).await, 0);
    for (tx, link) in [(&mut seller, there), (&mut eve, here)] {
        run(tx, &give_up_sql(link)).await.unwrap();
        for sql in [settle_sql(link, T0), sell_again_sql(link, T0)] {
            let found =
                format!("SELECT count(*) FROM ({sql} AS status) AS s WHERE status IS NOT NULL");
            assert_eq!(count(tx, &found).await, 0, "{sql}");
        }
    }
    seller.commit().await.unwrap();
    eve.commit().await.unwrap();
    let mut owner = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let waiting = format!("{ALL} WHERE status = 'waiting'");
    assert_eq!(
        count(&mut owner, &waiting).await,
        2,
        "nobody else's write hit them"
    );

    let mut seller = as_actor(&pool, &shop.acme, shop.seller).await;
    let sneaked = run(&mut seller, &link_sql(Uuid::now_v7(), shop.jandu, 1, T0)).await;
    assert_eq!(
        code_of(&sneaked.unwrap_err()),
        PERMISSION_DENIED,
        "RLS check"
    );
}

/// Even the superuser can't hang a link on another company's store or use
/// one order_ref twice, in any company.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_link_stays_in_its_company_with_its_own_ref(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let globex = company(&pool, "eve@globex.test").await;
    let theirs = store(&pool, &globex, "Mossoró", &[]).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let crossed = run(&mut tx, &link_sql(Uuid::now_v7(), theirs, 1, T0)).await;
    assert_eq!(code_of(&crossed.unwrap_err()), FOREIGN_KEY_VIOLATION);

    let ours = link(&pool, &shop, &[1]).await;
    let mut tx = as_superuser(&pool, &globex).await;
    let copied = Uuid::now_v7();
    let sql = link_sql(copied, theirs, 1, T0).replace(&ref_of(copied), &ref_of(ours));
    let again = run(&mut tx, &sql).await.unwrap_err();
    assert_eq!(
        again.as_database_error().unwrap().constraint(),
        Some("payment_links_order_ref_key")
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_never_changes_what_a_link_charges_for(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let id = link(&pool, &shop, &[1]).await;
    let born = |column: &str, value: &str| {
        link_sql(Uuid::now_v7(), shop.natal, 1, T0)
            .replace("expires_at)", &format!("expires_at, {column})"))
            .replace(
                "interval '24 hours')",
                &format!("interval '24 hours', {value})"),
            )
    };
    for sql in [
        "UPDATE payment_links SET total_cents = 5000".to_owned(),
        "UPDATE payment_links SET order_ref = order_ref".to_owned(),
        "UPDATE payment_links SET expires_at = expires_at".to_owned(),
        "UPDATE payment_links SET store_id = store_id".to_owned(),
        "UPDATE payment_links SET description = 'x'".to_owned(),
        "UPDATE payment_links SET decided_by = created_by".to_owned(),
        "UPDATE payment_link_units SET unit_price_cents = 1".to_owned(),
        "DELETE FROM payment_link_units".to_owned(),
        "DELETE FROM payment_links".to_owned(),
        "UPDATE sale_payments SET payment_link_id = NULL".to_owned(),
        born("status", "'cancelled'"),
        born("url", &format!("'{URL}'")),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let refused = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code_of(&refused), PERMISSION_DENIED, "{sql}");
    }
    // Who is the database's, from the acting user.
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    run(&mut tx, &give_up_sql(id)).await.unwrap();
    let stamped = format!(
        "{ALL} WHERE created_by = '{}' AND decided_by = '{}' AND refunded_by IS NULL",
        shop.seller, shop.acme.owner
    );
    assert_eq!(count(&mut tx, &stamped).await, 1);
    run(&mut tx, &settle_sql(id, T0)).await.unwrap();
    run(&mut tx, &refund_sql(id)).await.unwrap();
    let refunded = format!("{ALL} WHERE refunded_by = '{}'", shop.acme.owner);
    assert_eq!(count(&mut tx, &refunded).await, 1);
    let mut nobody = as_user(&pool, shop.acme.tenant, None).await;
    let unsigned = run(&mut nobody, &link_sql(Uuid::now_v7(), shop.natal, 1, T0)).await;
    assert_eq!(code_of(&unsigned.unwrap_err()), "SSACT");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_address_is_written_once_while_waiting(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let id = link(&pool, &shop, &[1]).await;
    let other = URL.replace("=1", "=2");
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    run(&mut tx, &url_sql(id, URL)).await.unwrap();
    run(&mut tx, &url_sql(id, URL)).await.unwrap();
    let again = run(&mut tx, &url_sql(id, &other)).await.unwrap_err();
    assert_eq!(code_of(&again), "SSLNK", "{again}");
    assert!(!again.to_string().contains("http"), "{again}");

    let given_up = link(&pool, &shop, &[2]).await;
    done(&pool, &shop, &give_up_sql(given_up)).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let late = run(&mut tx, &url_sql(given_up, URL)).await.unwrap_err();
    assert_eq!(code_of(&late), "SSLNK", "{late}");
}

/// What is known of the payment is written with the confirmation, once;
/// between changes of status only a paid link's reason moves.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_confirmed_payment_is_never_rewritten(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let waiting = link(&pool, &shop, &[1]).await;
    let paid = link(&pool, &shop, &[2]).await;
    done(&pool, &shop, &give_up_sql(paid)).await;
    done(&pool, &shop, &settle_sql(paid, &after("2 hours"))).await;
    for (id, set) in [
        (waiting, "method = 'pix'"),
        (waiting, "unsold_reason = 'refused', unsold_detail = 'x'"),
        (paid, "method = 'credit_card'"),
        (paid, "decided_at = now()"),
        (paid, "refunded_at = now()"),
        (
            paid,
            "status = 'refunded', refunded_at = now(), method = 'credit_card'",
        ),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let sql = format!("UPDATE payment_links SET {set} WHERE id = '{id}'");
        let refused = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code_of(&refused), "SSLNK", "{set}: {refused}");
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sql = format!("UPDATE payment_links SET unsold_detail = 'y' WHERE id = '{paid}'");
    run(&mut tx, &sql).await.unwrap();
}

/// The app can't say InfinitePay confirmed; a seller's word carries none of
/// its facts.
#[sqlx::test(migrations = "../../../migrations")]
async fn only_infinitepays_notice_speaks_for_infinitepay(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    let id = link(&pool, &shop, &[1]).await;
    let by = |who: &str, facts: &str| {
        format!("SELECT sales_settle_payment_link('{id}', {T0}, '{who}', 'pix'{facts})")
    };
    let facts = ", 1000, 1::smallint, 'slug', 'nsu', 'https://recibo.test/1'";
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let forged = run(&mut tx, &by("infinitepay", facts)).await.unwrap_err();
    assert_eq!(code_of(&forged), "SSLNK", "{forged}");
    for (who, facts) in [("seller", facts), ("infinitepay", ""), ("ana", "")] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        let refused = run(&mut tx, &by(who, facts)).await.unwrap_err();
        assert_eq!(code_of(&refused), CHECK_VIOLATION, "{who}: {refused}");
    }
}

/// As many units as it says, summing to its subtotal, from birth: one added
/// later fails too, even for free.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_links_units_add_up_at_commit(pool: PgPool) {
    let shop = link_shop(&pool, 3).await;
    let id = link(&pool, &shop, &[1]).await;
    let free = unit_sql(id, shop.natal, &code(2)).replace("1000", "0");
    let short = Uuid::now_v7();
    let cheap = Uuid::now_v7();
    for (statements, says) in [
        (
            vec![link_sql(short, shop.natal, 1, T0)],
            "1 units for 1000 cents, but it has 0",
        ),
        (
            vec![
                link_sql(cheap, shop.natal, 1, T0),
                unit_sql(cheap, shop.natal, &code(3)).replace("1000", "999"),
            ],
            "summing to 999 cents",
        ),
        (vec![free], "it has 2 units"),
    ] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        for sql in &statements {
            run(&mut tx, sql).await.unwrap();
        }
        let refused = tx.commit().await.unwrap_err();
        assert_eq!(code_of(&refused), "SSSUM", "{refused}");
        assert!(refused.to_string().contains(says), "{refused}");
    }
}

/// `sold` and a payment of that sale naming the link come together.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_sold_link_paid_the_sale_it_names_and_no_other(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    let id = link(&pool, &shop, &[1]).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sell_fully(&mut tx, shop.natal, &code(2)).await.unwrap();
    let sold = format!(
        "UPDATE payment_links SET status = 'sold', sale_id = '{sale}', method = 'pix',
                confirmed_by = 'seller', decided_at = {T0} WHERE id = '{id}'"
    );
    run(&mut tx, &sold).await.unwrap();
    let unpaid = tx.commit().await.unwrap_err();
    assert_eq!(code_of(&unpaid), "SSSAL", "{unpaid}");

    let pays = |sale: Uuid, method: &str, cents: i64, charge: &str| {
        format!(
            "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method,
                                        amount_cents, payment_link_id, charge_id)
             VALUES (uuidv7(), current_tenant_id(), '{sale}', '{}', 1, '{method}', {cents}, '{id}',
                     {charge})",
            shop.natal
        )
    };
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let other = sale_in(&mut tx, shop.natal).await.unwrap();
    let foreign = run(&mut tx, &pays(other, "pix", 1000, "NULL")).await;
    assert_eq!(
        code_of(&foreign.unwrap_err()),
        "SSLNK",
        "not the sale it made"
    );

    done(&pool, &shop, &settle_sql(id, &after("1 hour"))).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let made = format!("SELECT sale_id FROM payment_links WHERE id = '{id}'");
    let (made,): (Uuid,) = sqlx::query_as(sqlx::AssertSqlSafe(made))
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    let charge = Uuid::now_v7();
    let charged = format!(
        "INSERT INTO card_charges (id, tenant_id, store_id, idempotency_key, order_ref, method,
                                   amount_cents, installments, created_at)
         VALUES ('{charge}', current_tenant_id(), '{}', uuidv7(), '{}', 'credit_card', 1000, 1, now())",
        shop.natal,
        ref_of(charge)
    );
    let approved = format!("UPDATE card_charges SET status = 'approved' WHERE id = '{charge}'");
    let both = pays(made, "credit_card", 1000, &format!("'{charge}'"));
    for (sql, constraint) in [
        (pays(made, "pix", 1000, "NULL"), "sale_payments_link_key"),
        (both, "sale_payments_one_source"),
    ] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        run(&mut tx, &charged).await.unwrap();
        run(&mut tx, &approved).await.unwrap();
        let refused = run(&mut tx, &sql).await.unwrap_err();
        let db = refused.as_database_error().unwrap();
        assert_eq!(db.constraint(), Some(constraint), "{refused}");
    }
    for (method, cents) in [("credit_card", 1000), ("pix", 999)] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        // Without the first payment in the way, the facts must still agree.
        run(
            &mut tx,
            "ALTER TABLE sale_payments DROP CONSTRAINT sale_payments_link_key",
        )
        .await
        .unwrap();
        let refused = run(&mut tx, &pays(made, method, cents, "NULL")).await;
        let refused = refused.unwrap_err();
        let db = refused.as_database_error().unwrap();
        assert_eq!(
            db.constraint(),
            Some("sale_payments_link_fkey"),
            "{refused}"
        );
    }
}

/// One unit, one waiting link, until its deadline and 10 minutes.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_reserved_unit_enters_no_second_link_until_the_margin_passes(pool: PgPool) {
    let shop = link_shop(&pool, 2).await;
    link(&pool, &shop, &[1]).await;
    for (at, free) in [
        ("0 seconds", false),
        ("24 hours", false),
        ("24 hours 599 seconds", false),
        ("24 hours 10 minutes", true),
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let second = link_in(&mut tx, shop.natal, &[2, 1], &after(at)).await;
        assert_eq!(second.is_ok(), free, "{at}");
        if let Err(refused) = second {
            assert_eq!(code_of(&refused), "SSUNT", "{refused}");
            let says = format!(
                "unit {} is reserved by a payment link until 2020-03-11T12:10:00Z",
                code(1)
            );
            assert!(refused.to_string().contains(&says), "{refused}");
        }
    }
    let given_up = link(&pool, &shop, &[2]).await;
    done(&pool, &shop, &give_up_sql(given_up)).await;
    link(&pool, &shop, &[2]).await;
}

#[sqlx::test(migrations = "../../../migrations")]
async fn only_units_the_link_could_sell_are_reserved(pool: PgPool) {
    let shop = link_shop(&pool, 3).await;
    receive(
        &pool,
        &shop.acme,
        shop.acme.owner,
        (shop.jandu, shop.variant),
        &[code(4)],
    )
    .await;
    // Lots expiring on the link's last day, and the day before.
    for (n, expires_on) in [(5, "2020-03-11"), (6, "2020-03-10")] {
        let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
        let lot = Some(expires_on);
        receive_in(&mut tx, shop.natal, shop.variant, lot, &[code(n)])
            .await
            .unwrap();
        tx.commit().await.unwrap();
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    sell_fully(&mut tx, shop.natal, &code(2)).await.unwrap();
    tx.commit().await.unwrap();
    for (n, says) in [
        (1, None),
        (2, Some("only while in stock in the store")),
        (4, Some("only while in stock in the store")),
        (5, None),
        (
            6,
            Some("expires on 2020-03-10, before the payment link does"),
        ),
    ] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        let made = link_in(&mut tx, shop.natal, &[n], T0).await;
        match (made, says) {
            (Ok(_), None) => {}
            (Err(refused), Some(says)) => {
                assert_eq!(code_of(&refused), "SSUNT", "{refused}");
                assert!(refused.to_string().contains(says), "{refused}");
            }
            (made, _) => unreachable!("unit {n}: {made:?}"),
        }
    }
    let given_up = link(&pool, &shop, &[3]).await;
    done(&pool, &shop, &give_up_sql(given_up)).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let late = run(&mut tx, &unit_sql(given_up, shop.natal, &code(1))).await;
    assert_eq!(
        code_of(&late.unwrap_err()),
        "SSUNT",
        "a link that isn't waiting"
    );

    let bia = customer(&pool, &shop).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let archive = format!("UPDATE customers SET archived = true WHERE id = '{bia}'");
    run(&mut tx, &archive).await.unwrap();
    let sql = link_sql(Uuid::now_v7(), shop.natal, 1, T0)
        .replace("description,", "description, customer_id,")
        .replace("'Kaiak',", &format!("'Kaiak', '{bia}',"));
    assert_eq!(code_of(&run(&mut tx, &sql).await.unwrap_err()), "SSCUS");
}

/// A fixed snapshot would miss a link committed after it was taken: neither
/// reserving nor changing a unit goes on with one.
#[sqlx::test(migrations = "../../../migrations")]
async fn reservations_refuse_a_fixed_snapshot(pool: PgPool) {
    let shop = link_shop(&pool, 1).await;
    for what in ["link", "sale"] {
        let mut tx = pool.begin().await.unwrap();
        for sql in [
            "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ".to_owned(),
            format!(
                "SELECT set_config('app.tenant_id', '{}', true), set_config('app.user_id', '{}', true)",
                shop.acme.tenant, shop.seller
            ),
        ] {
            run(&mut tx, &sql).await.unwrap();
        }
        let refused = match what {
            "link" => link_in(&mut tx, shop.natal, &[1], T0).await,
            _ => sell_fully(&mut tx, shop.natal, &code(1)).await,
        };
        let refused = refused.unwrap_err().to_string();
        assert!(refused.contains("READ COMMITTED"), "{what}: {refused}");
    }
}
