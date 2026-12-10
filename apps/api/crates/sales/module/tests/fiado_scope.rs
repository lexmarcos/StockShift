//! Migration 0024: who sees a customer payment and what it settled (the
//! store policy on payments and allocations), the allocation order against
//! `sales_domain::DueOrder`, the customer's lock refusing a fixed snapshot,
//! and the foreign keys that keep an allocation on its payment's customer.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::Money;
use sales_domain::{DueOrder, allocate};
use sqlx::PgPool;
use time::{Date, OffsetDateTime};
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/fiado.rs"]
mod fiado;

use fiado::*;
use support::*;

async fn visible(pool: &PgPool, shop: &FiadoShop, actor: Uuid, sql: &str) -> i64 {
    let mut tx = as_actor(pool, &shop.acme, actor).await;
    count(&mut tx, sql).await
}

const PAYMENTS: &str = "SELECT count(*) FROM customer_payments";
const ALLOCATIONS: &str = "SELECT count(*) FROM customer_payment_allocations";

/// A payment belongs to the store it was received in; what it settled, to
/// the installment's store. The Natal seller sees her installment paid by
/// a payment received in Janduís (not the payment), and a payment received
/// in Natal that settled Janduís (not what it settled).
#[sqlx::test(migrations = "../../../migrations")]
async fn payments_and_what_they_settled_are_seen_from_their_own_stores(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    FiadoSale::new(&shop, &code(1), (300, 1, "2027-01-15"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let owner = shop.acme.owner;
    pay_in(&pool, &shop, (owner, shop.jandu), 300)
        .await
        .unwrap();
    assert_eq!(visible(&pool, &shop, shop.seller, PAYMENTS).await, 0);
    assert_eq!(visible(&pool, &shop, shop.seller, ALLOCATIONS).await, 1);

    receive(
        &pool,
        &shop.acme,
        owner,
        (shop.jandu, shop.variant),
        &[code(9)],
    )
    .await;
    FiadoSale::new(&shop, &code(9), (400, 1, "2027-01-20"))
        .in_store(shop.jandu)
        .commit(&pool, owner)
        .await
        .unwrap();
    pay_in(&pool, &shop, (owner, shop.natal), 400)
        .await
        .unwrap();
    assert_eq!(visible(&pool, &shop, shop.seller, PAYMENTS).await, 1);
    assert_eq!(
        visible(&pool, &shop, shop.seller, ALLOCATIONS).await,
        1,
        "the Janduís settlement stays out of her sight"
    );
    assert_eq!(visible(&pool, &shop, owner, ALLOCATIONS).await, 2);
}

/// The database settles in the order `DueOrder` sorts (due date, sale's
/// time, sale id, number), with the shares `allocate` computes.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_database_settles_in_due_order(pool: PgPool) {
    let shop = fiado_shop(&pool, 5).await;
    let sales = [
        (1, (300, 3, "2027-01-10"), "2026-12-10 15:00:00+00"),
        (2, (200, 2, "2027-01-10"), "2026-12-10 13:00:00+00"),
        (3, (90, 1, "2026-12-31"), "2026-12-10 16:00:00+00"),
        (4, (500, 4, "2026-12-31"), "2026-12-10 16:00:00+00"),
        (5, (120, 2, "2027-02-10"), "2026-12-10 12:00:00+00"),
    ];
    for (n, terms, at) in sales {
        FiadoSale::new(&shop, &code(n), terms)
            .sold_at(at)
            .commit(&pool, shop.seller)
            .await
            .unwrap();
    }
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let raw: Vec<(Date, OffsetDateTime, Uuid, i16, i64)> = sqlx::query_as(
        "SELECT i.due_on, s.sold_at, i.sale_id, i.number, i.amount_cents
         FROM sale_installments i JOIN sales s ON s.id = i.sale_id",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    let mut rows: Vec<(DueOrder, i64)> = raw
        .into_iter()
        .map(|(due_on, sold_at, sale, number, cents)| {
            let number = u8::try_from(number).unwrap();
            let order = DueOrder {
                due_on,
                sold_at,
                sale: sale.as_u128(),
                number,
            };
            (order, cents)
        })
        .collect();
    rows.sort();
    let owed: Vec<Money> = rows
        .iter()
        .map(|(_, c)| Money::from_cents(*c).unwrap())
        .collect();
    let shares = allocate(Money::from_cents(777).unwrap(), &owed).unwrap();
    let expected: Vec<(Uuid, i16, i64)> = rows
        .iter()
        .zip(&shares)
        .filter(|(_, share)| share.cents() > 0)
        .map(|((o, _), share)| (Uuid::from_u128(o.sale), i16::from(o.number), share.cents()))
        .collect();
    let paid = pay(&pool, &shop, shop.seller, 777).await.unwrap();
    assert_eq!(allocations(&mut tx, paid).await, expected);
}

/// A fixed snapshot would read the balance as it was before the lock.
#[sqlx::test(migrations = "../../../migrations")]
async fn the_customers_lock_refuses_a_fixed_snapshot(pool: PgPool) {
    let shop = fiado_shop(&pool, 1).await;
    FiadoSale::new(&shop, &code(1), (300, 1, "2027-01-15"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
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
    let refused = run(&mut tx, &customer_payment_sql(&shop, Uuid::now_v7(), 100)).await;
    let refused = refused.unwrap_err();
    assert!(
        refused
            .to_string()
            .contains("need READ COMMITTED isolation"),
        "{refused}"
    );
}

/// An allocation names its payment's customer and its installment's sale,
/// store and customer (composite FKs): even the superuser can't hang one
/// on another customer's payment, nor on another store.
#[sqlx::test(migrations = "../../../migrations")]
async fn an_allocation_stays_on_its_payments_customer(pool: PgPool) {
    let shop = fiado_shop(&pool, 2).await;
    FiadoSale::new(&shop, &code(1), (300, 1, "2027-01-15"))
        .commit(&pool, shop.seller)
        .await
        .unwrap();
    let ana = Uuid::now_v7();
    let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
    let insert = format!(
        "INSERT INTO customers (id, tenant_id, name) VALUES ('{ana}', current_tenant_id(), 'Ana')"
    );
    run(&mut tx, &insert).await.unwrap();
    tx.commit().await.unwrap();
    let anas = FiadoShop {
        acme: Company {
            tenant: shop.acme.tenant,
            owner: shop.acme.owner,
        },
        customer: ana,
        ..shop
    };
    FiadoSale::new(&anas, &code(2), (300, 1, "2027-01-15"))
        .commit(&pool, anas.seller)
        .await
        .unwrap();
    let marias = pay(&pool, &shop, shop.seller, 100).await.unwrap();
    let anas_payment = pay(&pool, &anas, anas.seller, 100).await.unwrap();
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let swap = format!(
        "UPDATE customer_payment_allocations SET customer_payment_id = '{anas_payment}'
         WHERE customer_payment_id = '{marias}'"
    );
    let refused = run(&mut tx, &swap).await.unwrap_err();
    assert_eq!(code_of(&refused), FOREIGN_KEY_VIOLATION, "{refused}");
    let mut tx = as_superuser(&pool, &shop.acme).await;
    let elsewhere = format!(
        "UPDATE customer_payment_allocations SET store_id = '{}' WHERE customer_payment_id = '{marias}'",
        shop.jandu
    );
    let refused = run(&mut tx, &elsewhere).await.unwrap_err();
    assert_eq!(code_of(&refused), FOREIGN_KEY_VIOLATION);
}
