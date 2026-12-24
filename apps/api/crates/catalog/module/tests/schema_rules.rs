//! Migration 0010's rules hold for direct SQL as the app role, not just for
//! the Rust use cases: each test tries to break one.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::{add_variant, as_app, as_app_user, code, company, product, run};

const PERMISSION_DENIED: &str = "42501";
const CHECK_VIOLATION: &str = "23514";
const UNIQUE_VIOLATION: &str = "23505";
const FOREIGN_KEY_VIOLATION: &str = "23503";

#[sqlx::test(migrations = "../../../migrations")]
async fn a_product_without_an_active_variant_never_commits(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let mut lonely = as_app(&pool, &acme).await;
    run(
        &mut lonely,
        "INSERT INTO products (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), 'Só')",
    )
    .await
    .unwrap();
    assert_eq!(code(&lonely.commit().await.unwrap_err()), "SSVAR");

    let (_, variant) = product(&pool, &acme, "Kaiak").await;
    let mut archive = as_app(&pool, &acme).await;
    sqlx::query("UPDATE variants SET archived = true WHERE id = $1")
        .bind(variant)
        .execute(&mut *archive)
        .await
        .unwrap();
    assert_eq!(code(&archive.commit().await.unwrap_err()), "SSVAR");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn two_active_variants_need_distinct_labels(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (product_id, first) = product(&pool, &acme, "Kaiak").await;

    let mut unlabeled = as_app(&pool, &acme).await;
    add_variant(&mut unlabeled, product_id, Uuid::now_v7(), Some("50 ml"))
        .await
        .unwrap();
    assert_eq!(code(&unlabeled.commit().await.unwrap_err()), "SSLBL");

    let mut labeled = as_app(&pool, &acme).await;
    sqlx::query("UPDATE variants SET label = 'M' WHERE id = $1")
        .bind(first)
        .execute(&mut *labeled)
        .await
        .unwrap();
    add_variant(&mut labeled, product_id, Uuid::now_v7(), Some("G"))
        .await
        .unwrap();
    let clash = add_variant(&mut labeled, product_id, Uuid::now_v7(), Some("g")).await;
    let clash = clash.unwrap_err();
    assert_eq!(code(&clash), UNIQUE_VIOLATION);
    assert_eq!(
        clash.as_database_error().unwrap().constraint(),
        Some("variants_active_label_key")
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_app_role_cannot_delete_move_or_forge_history(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (product_id, variant) = product(&pool, &acme, "Kaiak").await;
    let (other_product, _) = product(&pool, &acme, "Outro").await;
    let attempts = [
        format!("DELETE FROM variants WHERE id = '{variant}'"),
        format!("DELETE FROM products WHERE id = '{product_id}'"),
        format!("UPDATE variants SET product_id = '{other_product}' WHERE id = '{variant}'"),
        format!("UPDATE products SET tenant_id = tenant_id WHERE id = '{product_id}'"),
        "UPDATE categories SET parent_id = NULL".to_owned(),
        "UPDATE variant_price_changes SET sale_price_cents = 1".to_owned(),
        "DELETE FROM variant_price_changes".to_owned(),
        format!(
            "INSERT INTO variant_price_changes (tenant_id, variant_id, sale_price_cents, changed_by)
             VALUES (current_tenant_id(), '{variant}', 1, '{}')",
            acme.owner
        ),
    ];
    for sql in attempts {
        let mut tx = as_app(&pool, &acme).await;
        let error = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code(&error), PERMISSION_DENIED, "{sql}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_price_is_recorded_with_the_acting_user(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (_, variant) = product(&pool, &acme, "Kaiak").await;
    let mut tx = as_app(&pool, &acme).await;
    for cents in [100, 250] {
        sqlx::query("UPDATE variants SET sale_price_cents = $2 WHERE id = $1")
            .bind(variant)
            .bind(cents)
            .execute(&mut *tx)
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();

    let history: Vec<(i64, Uuid)> = sqlx::query_as(
        "SELECT sale_price_cents, changed_by FROM variant_price_changes
         WHERE variant_id = $1 ORDER BY id",
    )
    .bind(variant)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        history,
        [(100, acme.owner), (250, acme.owner)],
        "the unchanged 100 added nothing"
    );

    let mut anonymous = as_app_user(&pool, acme.tenant, None).await;
    let sql = format!("UPDATE variants SET sale_price_cents = 1 WHERE id = '{variant}'");
    assert_eq!(code(&run(&mut anonymous, &sql).await.unwrap_err()), "SSPRC");
}

#[sqlx::test(migrations = "../../../migrations")]
async fn categories_stop_at_two_levels(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (top, sub) = (Uuid::now_v7(), Uuid::now_v7());
    let mut tx = as_app(&pool, &acme).await;
    let insert = "INSERT INTO categories (id, tenant_id, parent_id, name) VALUES ($1, current_tenant_id(), $2, $3)";
    for (id, parent, name) in [(top, None, "Perfumes"), (sub, Some(top), "Feminino")] {
        sqlx::query(insert)
            .bind(id)
            .bind(parent)
            .bind(name)
            .execute(&mut *tx)
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();

    let mut deeper = as_app(&pool, &acme).await;
    let third = sqlx::query(insert)
        .bind(Uuid::now_v7())
        .bind(sub)
        .bind("Florais")
        .execute(&mut *deeper)
        .await;
    assert_eq!(code(&third.unwrap_err()), FOREIGN_KEY_VIOLATION);
    // Even the owner role can't hang a category that has children under another.
    let other_top = Uuid::now_v7();
    sqlx::query("INSERT INTO categories (id, tenant_id, name) VALUES ($1, $2, 'Outros')")
        .bind(other_top)
        .bind(acme.tenant)
        .execute(&pool)
        .await
        .unwrap();
    let demote = sqlx::query("UPDATE categories SET parent_id = $2 WHERE id = $1")
        .bind(top)
        .bind(other_top)
        .execute(&pool)
        .await;
    assert_eq!(code(&demote.unwrap_err()), FOREIGN_KEY_VIOLATION);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn barcodes_are_valid_gtins_unique_per_company(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "eve@globex.test").await;
    let (_, acme_variant) = product(&pool, &acme, "Kaiak").await;
    let (_, other_variant) = product(&pool, &acme, "Outro").await;
    let (_, globex_variant) = product(&pool, &globex, "Kaiak").await;
    let insert = "INSERT INTO variant_barcodes (tenant_id, code, variant_id) VALUES (current_tenant_id(), $1, $2)";

    let mut tx = as_app(&pool, &acme).await;
    sqlx::query(insert)
        .bind("4006381333931")
        .bind(acme_variant)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let other_spelling = sqlx::query(insert)
        .bind("04006381333931")
        .bind(other_variant)
        .execute(&mut *as_app(&pool, &acme).await)
        .await
        .unwrap_err();
    assert_eq!(
        code(&other_spelling),
        UNIQUE_VIOLATION,
        "same code as GTIN-14"
    );
    for (bad, expected) in [
        ("4006381333932", CHECK_VIOLATION),
        ("4006381333931", UNIQUE_VIOLATION),
        ("abc", CHECK_VIOLATION),
    ] {
        let mut tx = as_app(&pool, &acme).await;
        let error = sqlx::query(insert)
            .bind(bad)
            .bind(other_variant)
            .execute(&mut *tx)
            .await
            .unwrap_err();
        assert_eq!(code(&error), expected, "{bad}");
    }
    let mut tx = as_app(&pool, &globex).await;
    sqlx::query(insert)
        .bind("4006381333931")
        .bind(globex_variant)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_product_cannot_get_a_ninth_photo(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (product_id, _) = product(&pool, &acme, "Kaiak").await;
    let insert = "INSERT INTO product_photos (id, tenant_id, product_id, storage_key, content_type, width, height, byte_size, position)
                  VALUES (uuidv7(), current_tenant_id(), $1, $2, 'image/png', 1, 1, 1, $3)";
    let mut tx = as_app(&pool, &acme).await;
    for position in 0..8i16 {
        let key = format!("{:064x}", position);
        sqlx::query(insert)
            .bind(product_id)
            .bind(key)
            .bind(position)
            .execute(&mut *tx)
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();

    for position in [8i16, 0] {
        let mut tx = as_app(&pool, &acme).await;
        let key = format!("{:064x}", 100 + position);
        let error = sqlx::query(insert)
            .bind(product_id)
            .bind(key)
            .bind(position)
            .execute(&mut *tx)
            .await
            .unwrap_err();
        assert!(
            [CHECK_VIOLATION, UNIQUE_VIOLATION].contains(&code(&error).as_str()),
            "{error}"
        );
    }
    let mut tx = as_app(&pool, &acme).await;
    let path_key = sqlx::query(insert)
        .bind(product_id)
        .bind("../../etc/passwd")
        .bind(0i16)
        .execute(&mut *tx)
        .await;
    assert_eq!(
        code(&path_key.unwrap_err()),
        CHECK_VIOLATION,
        "storage keys are 64 hex chars only"
    );
}

#[sqlx::test(migrations = "../../../migrations")]
async fn another_companys_catalog_is_invisible_to_the_app_role(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "eve@globex.test").await;
    let (product_id, variant) = product(&pool, &acme, "Kaiak").await;
    let mut setup = as_app(&pool, &acme).await;
    for sql in [
        "INSERT INTO brands (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), 'Natura')".to_owned(),
        "INSERT INTO categories (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), 'Perfumes')".to_owned(),
        "INSERT INTO tags (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), 'Doce')".to_owned(),
        format!("INSERT INTO product_tags (tenant_id, product_id, tag_id) SELECT current_tenant_id(), '{product_id}', id FROM tags"),
        format!("INSERT INTO variant_barcodes (tenant_id, code, variant_id) VALUES (current_tenant_id(), '73513537', '{variant}')"),
        format!("INSERT INTO product_photos (id, tenant_id, product_id, storage_key, content_type, width, height, byte_size, position)
                 VALUES (uuidv7(), current_tenant_id(), '{product_id}', repeat('a', 64), 'image/png', 1, 1, 1, 0)"),
    ] {
        run(&mut setup, &sql).await.unwrap();
    }
    setup.commit().await.unwrap();

    let tables = [
        "brands",
        "categories",
        "tags",
        "products",
        "product_tags",
        "variants",
        "variant_barcodes",
        "variant_price_changes",
        "product_photos",
    ];
    for (who, expected) in [(&globex, 0i64), (&acme, 1)] {
        let mut tx = as_app(&pool, who).await;
        for table in tables {
            let (count,): (i64,) =
                sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
                    .fetch_one(&mut *tx)
                    .await
                    .unwrap();
            assert_eq!(count, expected, "{table}");
        }
    }
    let mut eve = as_app(&pool, &globex).await;
    let cross = format!(
        "INSERT INTO variants (id, tenant_id, product_id, sale_price_cents) VALUES (uuidv7(), '{}', '{product_id}', 1)",
        acme.tenant
    );
    let error = run(&mut eve, &cross).await.unwrap_err();
    assert_eq!(
        code(&error),
        PERMISSION_DENIED,
        "RLS WITH CHECK refuses another tenant_id"
    );
}

/// The row CHECKs refuse direct SQL that skips catalog-domain.
#[sqlx::test(migrations = "../../../migrations")]
async fn row_checks_refuse_values_the_domain_would_reject(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (product_id, variant) = product(&pool, &acme, "Kaiak").await;
    let photo = |values: &str| {
        format!(
            "INSERT INTO product_photos (id, tenant_id, product_id, storage_key, content_type, width, height, byte_size, position)
             VALUES (uuidv7(), current_tenant_id(), '{product_id}', repeat('b', 64), {values}, 0)"
        )
    };
    let attempts = [
        "INSERT INTO brands (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), '  ')".to_owned(),
        "INSERT INTO tags (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), repeat('x', 61))".to_owned(),
        "INSERT INTO categories (id, tenant_id, name) VALUES (uuidv7(), current_tenant_id(), ' Perfumes')".to_owned(),
        format!("UPDATE products SET name = E'Kaiak\\nAventura' WHERE id = '{product_id}'"),
        format!("UPDATE products SET description = repeat('d', 2001) WHERE id = '{product_id}'"),
        format!("UPDATE variants SET sale_price_cents = -1 WHERE id = '{variant}'"),
        format!("UPDATE variants SET net_content_tenths = 0, net_content_unit = 'g' WHERE id = '{variant}'"),
        format!("UPDATE variants SET label = '' WHERE id = '{variant}'"),
        photo("'image/gif', 1, 1, 1"),
        photo("'image/png', 0, 1, 1"),
        photo("'image/png', 1, 20001, 1"),
        photo("'image/png', 1, 1, 5242881"),
    ];
    for sql in attempts {
        let mut tx = as_app(&pool, &acme).await;
        let error = run(&mut tx, &sql).await.unwrap_err();
        assert_eq!(code(&error), CHECK_VIOLATION, "{sql}");
    }
}

/// The variant rules count rows in a later statement; a fixed snapshot
/// (REPEATABLE READ, SERIALIZABLE) could miss a concurrent change: refused.
#[sqlx::test(migrations = "../../../migrations")]
async fn variant_changes_need_read_committed(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let (product_id, _) = product(&pool, &acme, "Kaiak").await;
    let mut tx = pool.begin().await.unwrap();
    let actor = format!(
        "SELECT set_config('app.tenant_id', '{}', true), set_config('app.user_id', '{}', true)",
        acme.tenant, acme.owner
    );
    let setup = [
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ".to_owned(),
        "SET LOCAL ROLE stockshift_app".to_owned(),
        actor,
    ];
    for statement in setup {
        sqlx::query(sqlx::AssertSqlSafe(statement))
            .execute(&mut *tx)
            .await
            .unwrap();
    }
    add_variant(&mut tx, product_id, Uuid::now_v7(), Some("50 ml"))
        .await
        .unwrap();

    let refused = tx.commit().await.unwrap_err();
    assert_eq!(code(&refused), "SSVAR");
    assert!(refused.to_string().contains("READ COMMITTED"), "{refused}");
}
