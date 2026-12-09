//! Store scope (migration 0013) holds for direct SQL as the app role: a
//! member of one store can neither read nor write another store's rows,
//! another company's rows are invisible, owners see every store, and
//! membership changes follow identity's "don't outrank" rule.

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
    natal_seller: Uuid,
    variant: Uuid,
}

/// Two stores; a stock operator received a unit in each.
async fn shop(pool: &PgPool) -> Shop {
    let acme = company(pool, "ana@acme.test").await;
    let operator = member(pool, &acme, "stock_operator").await;
    let natal_seller = member(pool, &acme, "seller").await;
    let natal = store(pool, &acme, "Natal", &[operator, natal_seller]).await;
    let jandu = store(pool, &acme, "Janduís", &[operator]).await;
    let variant = variant(pool, &acme, "Kaiak").await;
    receive(pool, &acme, operator, (natal, variant), &[code(1)]).await;
    receive(pool, &acme, operator, (jandu, variant), &[code(2)]).await;
    Shop {
        acme,
        natal,
        jandu,
        natal_seller,
        variant,
    }
}

const SCOPED_TABLES: [&str; 6] = [
    "stores",
    "user_stores",
    "stock_entries",
    "stock_entry_items",
    "units",
    "unit_movements",
];

async fn visible(tx: &mut Tx, table: &str, store: Uuid) -> i64 {
    let column = match table {
        "stores" => "id",
        "unit_movements" => "coalesce(to_store, from_store)",
        _ => "store_id",
    };
    count(
        tx,
        &format!("SELECT count(*) FROM {table} WHERE {column} = '{store}'"),
    )
    .await
}

#[sqlx::test(migrations = "../../../migrations")]
async fn members_read_only_their_stores_and_owners_read_all(pool: PgPool) {
    let shop = shop(&pool).await;
    let mut seller = as_actor(&pool, &shop.acme, shop.natal_seller).await;
    let mut owner = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    for table in SCOPED_TABLES {
        assert!(
            visible(&mut seller, table, shop.natal).await > 0,
            "{table}: own store"
        );
        assert_eq!(
            visible(&mut seller, table, shop.jandu).await,
            0,
            "{table}: other store"
        );
        assert!(
            visible(&mut owner, table, shop.jandu).await > 0,
            "{table}: owner"
        );
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn another_company_and_an_unset_actor_see_nothing(pool: PgPool) {
    let shop = shop(&pool).await;
    let other = company(&pool, "bia@other.test").await;
    let mut stranger = as_actor(&pool, &other, other.owner).await;
    let mut nobody = as_user(&pool, shop.acme.tenant, None).await;
    for table in SCOPED_TABLES {
        assert_eq!(
            visible(&mut stranger, table, shop.natal).await,
            0,
            "{table}: other company"
        );
        assert_eq!(
            visible(&mut nobody, table, shop.natal).await,
            0,
            "{table}: no actor"
        );
    }
    assert_eq!(count(&mut stranger, "SELECT count(*) FROM lots").await, 0);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn nobody_writes_into_a_store_they_cant_access(pool: PgPool) {
    let shop = shop(&pool).await;
    let mut seller = as_actor(&pool, &shop.acme, shop.natal_seller).await;
    let entry = receive_in(&mut seller, shop.jandu, shop.variant, None, &[code(3)]).await;
    assert_eq!(code_of(&entry.unwrap_err()), PERMISSION_DENIED);

    let other = company(&pool, "bia@other.test").await;
    let mut stranger = as_actor(&pool, &other, other.owner).await;
    let foreign = receive_in(&mut stranger, shop.natal, shop.variant, None, &[code(4)]).await;
    assert!(foreign.is_err(), "another company's store and variant");

    let mut seller = as_actor(&pool, &shop.acme, shop.natal_seller).await;
    let writes = [
        format!(
            "UPDATE units SET status = 'sold' WHERE store_id = '{}'",
            shop.jandu
        ),
        format!("UPDATE stores SET name = 'X' WHERE id = '{}'", shop.jandu),
        format!("DELETE FROM user_stores WHERE store_id = '{}'", shop.jandu),
    ];
    for sql in writes {
        run(&mut seller, &sql).await.unwrap();
    }
    let mut owner = as_actor(&pool, &shop.acme, shop.acme.owner).await;
    let jandu = format!(
        "SELECT count(*) FROM units WHERE store_id = '{}' AND status = 'in_stock'",
        shop.jandu
    );
    assert_eq!(
        count(&mut owner, &jandu).await,
        1,
        "the invisible rows were untouched"
    );
    let members = format!(
        "SELECT count(*) FROM user_stores WHERE store_id = '{}'",
        shop.jandu
    );
    assert_eq!(count(&mut owner, &members).await, 1);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_store_creator_gets_access_and_owners_need_none(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let manager = member(&pool, &acme, "manager").await;
    for (actor, rows) in [(manager, 1), (acme.owner, 0)] {
        let id = Uuid::now_v7();
        let mut tx = as_actor(&pool, &acme, actor).await;
        let insert = format!(
            "INSERT INTO stores (id, tenant_id, name) VALUES ('{id}', current_tenant_id(), 'S {id}')"
        );
        run(&mut tx, &insert).await.unwrap();
        assert_eq!(visible(&mut tx, "stores", id).await, 1, "creator sees it");
        assert_eq!(
            visible(&mut tx, "user_stores", id).await,
            rows,
            "membership rows"
        );
        tx.commit().await.unwrap();
    }
    // Creating is the one write outside the store scope; it stays inside
    // the company, even for an owner (whom the creator trigger skips).
    let other = company(&pool, "bia@other.test").await;
    let mut tx = as_actor(&pool, &acme, acme.owner).await;
    let foreign = format!(
        "INSERT INTO stores (id, tenant_id, name) VALUES (uuidv7(), '{}', 'Foreign')",
        other.tenant
    );
    let refused = run(&mut tx, &foreign).await.unwrap_err();
    assert_eq!(code_of(&refused), PERMISSION_DENIED);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn membership_changes_never_reach_users_who_outrank_the_actor(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let manager = member(&pool, &acme, "manager").await;
    let peer = member(&pool, &acme, "manager").await;
    let seller = member(&pool, &acme, "seller").await;
    let natal = store(&pool, &acme, "Natal", &[manager]).await;
    let add = |user: Uuid| {
        format!(
            "INSERT INTO user_stores (tenant_id, user_id, store_id) VALUES (current_tenant_id(), '{user}', '{natal}')"
        )
    };
    let remove = |user: Uuid| {
        format!("DELETE FROM user_stores WHERE user_id = '{user}' AND store_id = '{natal}'")
    };
    let cases = [
        (add(acme.owner), Some("SSESC")),
        (add(peer), None),
        (add(seller), None),
        (remove(peer), None),
        (remove(manager), None),
    ];
    for (sql, expected) in cases {
        let mut tx = as_actor(&pool, &acme, manager).await;
        let result = run(&mut tx, &sql).await;
        assert_eq!(
            result.as_ref().err().map(code_of).as_deref(),
            expected,
            "{sql}"
        );
        if result.is_ok() {
            tx.commit().await.unwrap();
        }
    }
    let mut owner = as_actor(&pool, &acme, acme.owner).await;
    run(&mut owner, &format!("INSERT INTO user_stores (tenant_id, user_id, store_id) VALUES (current_tenant_id(), '{}', '{natal}')", acme.owner)).await.unwrap();
    owner.commit().await.unwrap();
    let mut seller_tx = as_actor(&pool, &acme, seller).await;
    let refused = run(&mut seller_tx, &remove(acme.owner)).await.unwrap_err();
    assert_eq!(
        code_of(&refused),
        "SSESC",
        "a seller member can't remove an owner"
    );
}
