//! Migration 0030 turns every stored `weight_grams` into a net content in
//! grams with the same amount (tenths = grams × 10); weights above 100 kg,
//! which the old 1 t ceiling let through, were typos and are cleared.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";
/// Last migration with `variants.weight_grams`.
const BEFORE_NET_CONTENT: i64 = 29;

/// A company's (tenant, owner).
async fn signup_company(pool: &PgPool) -> (Uuid, Uuid) {
    let (tenant, owner) = (Uuid::now_v7(), Uuid::now_v7());
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, 'ana@acme.test', 'Ana', $3, $4, $5, now() + interval '30 days')",
    )
    .bind(tenant)
    .bind(owner)
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(Uuid::now_v7().as_bytes().repeat(2))
    .execute(pool)
    .await
    .unwrap();
    (tenant, owner)
}

/// One product with a labelled variant per weight; returns (weight, variant id).
async fn weighed_variants(pool: &PgPool, weights: &[Option<i32>]) -> Vec<(Option<i32>, Uuid)> {
    let (tenant, owner) = signup_company(pool).await;
    let product = Uuid::now_v7();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SELECT set_config('app.user_id', $1, true)")
        .bind(owner.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO products (id, tenant_id, name) VALUES ($1, $2, 'Kit')")
        .bind(product)
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .unwrap();
    let mut variants = Vec::new();
    for (position, weight) in weights.iter().enumerate() {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO variants (id, tenant_id, product_id, label, weight_grams, sale_price_cents)
             VALUES ($1, $2, $3, $4, $5, 100)",
        )
        .bind(id)
        .bind(tenant)
        .bind(product)
        .bind(format!("V{position}"))
        .bind(weight)
        .execute(&mut *tx)
        .await
        .unwrap();
        variants.push((*weight, id));
    }
    tx.commit().await.unwrap();
    variants
}

async fn net_content(pool: &PgPool, variant: Uuid) -> (Option<i32>, Option<String>) {
    sqlx::query_as("SELECT net_content_tenths, net_content_unit FROM variants WHERE id = $1")
        .bind(variant)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = false)]
async fn stored_weights_become_grams_in_tenths(pool: PgPool) {
    let migrator = sqlx::migrate!("../../migrations");
    migrator.run_to(BEFORE_NET_CONTENT, &pool).await.unwrap();
    let weights = [
        Some(1),
        Some(250),
        Some(100_000),
        Some(100_001),
        Some(1_000_000),
        None,
    ];
    let variants = weighed_variants(&pool, &weights).await;

    migrator.run(&pool).await.unwrap();

    let g = Some("g".to_owned());
    let expected = [
        (Some(10), g.clone()),
        (Some(2_500), g.clone()),
        (Some(1_000_000), g),
        (None, None),
        (None, None),
        (None, None),
    ];
    for ((weight, id), expected) in variants.into_iter().zip(expected) {
        assert_eq!(net_content(&pool, id).await, expected, "{weight:?} g");
    }
}
