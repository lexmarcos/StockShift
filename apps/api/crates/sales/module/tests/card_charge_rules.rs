//! Migration 0025, tried directly against the database as the app role (or
//! the superuser where a rule binds every role): who sees a charge, what
//! nobody can edit, what a payment made with one must agree with, and the
//! two locks that keep a charge from paying a sale and being undone
//! (declined or refunded).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/charges.rs"]
mod charges;

use charges::*;
use support::*;

const ALL: &str = "SELECT count(*) FROM card_charges";

#[sqlx::test(migrations = "../../../migrations")]
async fn a_charge_is_seen_and_changed_only_from_its_store_and_company(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let globex = company(&pool, "eve@globex.test").await;
    approved(&pool, &shop, 1).await;
    let there = charge_in(&pool, &shop, (shop.acme.owner, shop.jandu), 2, &[]).await;

    let mut owner = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    assert_eq!(count(&mut owner, ALL).await, 2);
    let mut seller = as_actor(&pool, &shop.acme, shop.seller).await;
    assert_eq!(count(&mut seller, ALL).await, 1, "only Natal's");
    let mut eve = as_actor(&pool, &globex, globex.owner).await;
    assert_eq!(count(&mut eve, ALL).await, 0, "another company's");

    run(&mut seller, &status_sql(there, "approved"))
        .await
        .unwrap();
    run(&mut eve, &status_sql(there, "approved")).await.unwrap();
    seller.commit().await.unwrap();
    eve.commit().await.unwrap();
    let open = format!("{ALL} WHERE id = '{there}' AND status = 'open'");
    assert_eq!(
        count(&mut owner, &open).await,
        1,
        "nobody else's write hit it"
    );

    let mut seller = as_actor(&pool, &shop.acme, shop.seller).await;
    let sneaked = run(&mut seller, &charge_sql(Uuid::now_v7(), shop.jandu, 3)).await;
    assert_eq!(
        code_of(&sneaked.unwrap_err()),
        PERMISSION_DENIED,
        "RLS check"
    );
}

/// Even the superuser can't hang a charge on another company's store, nor
/// use one order_ref twice, in any company.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_charge_stays_in_its_company_with_its_own_ref(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let globex = company(&pool, "eve@globex.test").await;
    let theirs = store(&pool, &globex, "Mossoró", &[]).await;
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let crossed = run(&mut tx, &charge_sql(Uuid::now_v7(), theirs, 1)).await;
    assert_eq!(code_of(&crossed.unwrap_err()), FOREIGN_KEY_VIOLATION);

    approved(&pool, &shop, 1).await;
    let mut tx = as_superuser(&pool, &globex).await;
    let again = run(&mut tx, &charge_sql(Uuid::now_v7(), theirs, 1)).await;
    let again = again.unwrap_err();
    assert_eq!(
        again.as_database_error().unwrap().constraint(),
        Some("card_charges_order_ref_key")
    );
}

/// The app creates open charges and changes their status; nothing else is
/// its to write, the return codes included.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_writes_nothing_but_the_status(pool: PgPool) {
    let shop = charge_shop(&pool, 0).await;
    let id = approved(&pool, &shop, 1).await;
    let born_approved = charge_sql(Uuid::now_v7(), shop.natal, 2)
        .replace("created_at)", "created_at, status)")
        .replace("now())", "now(), 'approved')");
    for sql in [
        "UPDATE card_charges SET amount_cents = 5000".to_owned(),
        "UPDATE card_charges SET installments = 1".to_owned(),
        "UPDATE card_charges SET store_id = store_id".to_owned(),
        "UPDATE card_charges SET order_ref = order_ref".to_owned(),
        "UPDATE card_charges SET nsu = uuidv7(), aut = 'A1', returned_at = now()".to_owned(),
        "UPDATE card_charges SET decided_by = created_by".to_owned(),
        "UPDATE sale_payments SET charge_id = NULL".to_owned(),
        "DELETE FROM card_charges".to_owned(),
        "SELECT count(*) FROM charge_return_attempts".to_owned(),
        "DELETE FROM charge_return_attempts".to_owned(),
        born_approved,
    ] {
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let refused = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code_of(&refused), PERMISSION_DENIED, "{sql}");
    }
    // Who and when are the database's, from the acting user.
    let mut tx = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    run(&mut tx, &status_sql(id, "approved")).await.unwrap();
    run(&mut tx, &status_sql(id, "refunded")).await.unwrap();
    let stamped = format!(
        "{ALL} WHERE created_by = '{0}' AND decided_by = '{0}' AND decided_at IS NOT NULL
           AND refunded_by = '{1}' AND refunded_at IS NOT NULL",
        shop.seller, shop.acme.owner
    );
    assert_eq!(
        count(&mut tx, &stamped).await,
        1,
        "approving again restamps nothing; the refund has its own author"
    );
    // A corrected answer is the corrector's.
    let other = approved(&pool, &shop, 4).await;
    run(&mut tx, &status_sql(other, "declined")).await.unwrap();
    let corrected = format!(
        "{ALL} WHERE id = '{other}' AND status = 'declined' AND decided_by = '{}'
           AND refunded_by IS NULL",
        shop.acme.owner
    );
    assert_eq!(count(&mut tx, &corrected).await, 1);
    let mut nobody = as_user(&pool, shop.acme.tenant, None).await;
    let unsigned = run(&mut nobody, &charge_sql(Uuid::now_v7(), shop.natal, 3)).await;
    assert_eq!(code_of(&unsigned.unwrap_err()), "SSACT");
}

/// Store, method and amount by foreign key, approved by trigger, once by
/// the unique key: for every role.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_agrees_with_its_charge(pool: PgPool) {
    let shop = charge_shop(&pool, 1).await;
    let id = approved(&pool, &shop, 1).await;
    for facts in [
        (shop.jandu, "credit_card", 1000),
        (shop.natal, "debit_card", 1000),
        (shop.natal, "pix", 1000),
        (shop.natal, "credit_card", 999),
    ] {
        let mut tx = as_superuser(&pool, &shop.acme).await;
        let sale = sale_in(&mut tx, facts.0).await.unwrap();
        let refused = run(&mut tx, &payment_with_sql(sale, id, facts)).await;
        let refused = refused.unwrap_err();
        assert_eq!(
            refused.as_database_error().unwrap().constraint(),
            Some("sale_payments_charge_fkey"),
            "{facts:?}: {refused}"
        );
    }
    let fits = (shop.natal, "credit_card", 1000);
    let who = (shop.seller, shop.natal);
    for (n, statuses) in [
        (2, [].as_slice()),
        (3, &["declined"]),
        (4, &["approved", "refunded"]),
    ] {
        let unpaid = charge_in(&pool, &shop, who, n, statuses).await;
        let mut tx = as_superuser(&pool, &shop.acme).await;
        let sale = sale_in(&mut tx, shop.natal).await.unwrap();
        let refused = run(&mut tx, &payment_with_sql(sale, unpaid, fits)).await;
        assert_eq!(code_of(&refused.unwrap_err()), "SSCHG", "{statuses:?}");
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    sell_with(&mut tx, &shop, (&code(1), id)).await.unwrap();
    tx.commit().await.unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let second = sale_in(&mut tx, shop.natal).await.unwrap();
    let refused = run(&mut tx, &payment_with_sql(second, id, fits)).await;
    assert_eq!(
        refused
            .unwrap_err()
            .as_database_error()
            .unwrap()
            .constraint(),
        Some("sale_payments_charge_key")
    );
}

/// The foreign key's KEY SHARE conflicts neither with NO KEY UPDATE nor
/// with an uncommitted change of status: only the trigger's own lock makes
/// the payment wait, and then read that change.
async fn a_payment_waits_for(pool: PgPool, undone: &str) {
    let shop = charge_shop(&pool, 1).await;
    let id = approved(&pool, &shop, 1).await;
    let mut undo = as_actor(&pool, &shop.acme, shop.seller).await;
    run(&mut undo, &status_sql(id, undone)).await.unwrap();

    let mut sale = as_actor(&pool, &shop.acme, shop.seller).await;
    let selling = tokio::spawn(async move {
        let sold = sell_with(&mut sale, &shop, (&code(1), id)).await;
        sold.map(|_| ())
    });
    until_waiting_on_a_lock(&pool, &selling).await;
    undo.commit().await.unwrap();

    let refused = selling.await.unwrap().unwrap_err();
    assert_eq!(code_of(&refused), "SSCHG", "{refused}");
    let says = format!("it is {undone}");
    assert!(refused.to_string().contains(&says), "{refused}");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_waits_for_a_refund_of_its_charge_and_is_refused(pool: PgPool) {
    a_payment_waits_for(pool, "refunded").await;
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_payment_waits_for_a_decline_of_its_charge_and_is_refused(pool: PgPool) {
    a_payment_waits_for(pool, "declined").await;
}

/// The other way around: undoing the approval waits for the sale and then
/// finds the payment it committed.
async fn undoing_waits_for_a_sale(pool: PgPool, undone: &'static str) {
    let shop = charge_shop(&pool, 1).await;
    let id = approved(&pool, &shop, 1).await;
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let sale = sell_with(&mut tx, &shop, (&code(1), id)).await.unwrap();

    let mut undo = as_actor(&pool, &shop.acme, shop.seller).await;
    let undoing = tokio::spawn(async move { run(&mut undo, &status_sql(id, undone)).await });
    until_waiting_on_a_lock(&pool, &undoing).await;
    tx.commit().await.unwrap();

    let refused = undoing.await.unwrap().unwrap_err().to_string();
    let says = format!("can't be {undone}: it paid sale {sale}");
    assert!(refused.contains(&says), "{refused}");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_refund_waits_for_a_sale_paid_with_its_charge_and_is_refused(pool: PgPool) {
    undoing_waits_for_a_sale(pool, "refunded").await;
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_decline_waits_for_a_sale_paid_with_its_charge_and_is_refused(pool: PgPool) {
    undoing_waits_for_a_sale(pool, "declined").await;
}

/// A fixed snapshot would miss a sale committed after it was taken.
#[sqlx::test(migrations = "../../../migrations")]
async fn undoing_an_approval_refuses_a_fixed_snapshot(pool: PgPool) {
    let shop = charge_shop(&pool, 1).await;
    let id = approved(&pool, &shop, 1).await;
    for undone in ["refunded", "declined"] {
        let mut tx = pool.begin().await.unwrap();
        for sql in [
            "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ".to_owned(),
            "SET LOCAL ROLE stockshift_app".to_owned(),
            format!(
                "SELECT set_config('app.tenant_id', '{}', true), set_config('app.user_id', '{}', true)",
                shop.acme.tenant, shop.seller
            ),
        ] {
            run(&mut tx, &sql).await.unwrap();
        }
        let refused = run(&mut tx, &status_sql(id, undone)).await.unwrap_err();
        assert!(
            refused.to_string().contains("READ COMMITTED"),
            "{undone}: {refused}"
        );
    }
}
