//! company_logos (migration 0037) as the app role: the CHECKs take exactly
//! what `LogoFacts` accepts, and each company reads, writes and deletes only
//! its own logo.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

mod support;

use identity_domain::{LogoFacts, LogoFormat, MAX_LOGO_BYTES, MAX_LOGO_SIDE};
use sqlx::PgPool;
use support::{Company, as_actor, company, sql_state};
use uuid::Uuid;

const CHECK_VIOLATION: Option<&str> = Some("23514");
const INSUFFICIENT_PRIVILEGE: Option<&str> = Some("42501");

/// Signature + IHDR of a `width`x`height` PNG, then zeros up to `size`.
fn png(width: u32, height: u32, size: usize) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    bytes.resize(size.max(bytes.len()), 0);
    bytes
}

/// Writes a logo as the app does; the SQLSTATE of the refusal, if any.
async fn write(
    pool: &PgPool,
    company: &Company,
    content_type: &str,
    sides: (u32, u32),
    bytes: &[u8],
) -> Option<String> {
    let mut tx = as_actor(pool, company, company.owner).await;
    let written = sqlx::query(
        "INSERT INTO company_logos (tenant_id, id, content_type, width, height, bytes)
         VALUES (current_tenant_id(), $1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id) DO UPDATE SET id = EXCLUDED.id,
           content_type = EXCLUDED.content_type, width = EXCLUDED.width,
           height = EXCLUDED.height, bytes = EXCLUDED.bytes",
    )
    .bind(Uuid::now_v7())
    .bind(content_type)
    .bind(i64::from(sides.0))
    .bind(i64::from(sides.1))
    .bind(bytes)
    .execute(&mut *tx)
    .await;
    if written.is_err() {
        return sql_state(&written);
    }
    sql_state(&tx.commit().await)
}

async fn widths(pool: &PgPool, company: &Company) -> Vec<i32> {
    let mut tx = as_actor(pool, company, company.owner).await;
    let rows: Vec<(i32,)> = sqlx::query_as("SELECT width FROM company_logos")
        .fetch_all(&mut *tx)
        .await
        .unwrap();
    rows.into_iter().map(|(width,)| width).collect()
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_checks_take_exactly_what_the_domain_accepts(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let cases = [
        (1, 1, 0),
        (MAX_LOGO_SIDE, MAX_LOGO_SIDE, 0),
        (MAX_LOGO_SIDE + 1, 1, 0),
        (1, MAX_LOGO_SIDE + 1, 0),
        (0, 1, 0),
        (1, 0, 0),
        (1, 1, MAX_LOGO_BYTES),
        (1, 1, MAX_LOGO_BYTES + 1),
    ];
    for (width, height, size) in cases {
        let bytes = png(width, height, size);
        let accepted = LogoFacts::inspect(&bytes).is_ok();
        let stored = write(&pool, &acme, "image/png", (width, height), &bytes).await;
        let expected = if accepted { None } else { CHECK_VIOLATION };
        assert_eq!(stored.as_deref(), expected, "{width}x{height}, {size}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_stored_type_is_the_one_the_bytes_start_with(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let files: [&[u8]; 5] = [
        &png(1, 1, 0),
        &[0xFF, 0xD8, 0xFF, 0xE0],
        b"RIFF\0\0\0\0WEBPVP8 ",
        b"<svg/>",
        b"",
    ];
    for bytes in files {
        let sniffed = LogoFormat::sniff(bytes).map(LogoFormat::content_type);
        for content_type in ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] {
            let stored = write(&pool, &acme, content_type, (1, 1), bytes).await;
            let matches = sniffed == Some(content_type);
            let expected = if matches { None } else { CHECK_VIOLATION };
            assert_eq!(stored.as_deref(), expected, "{content_type}: {bytes:?}");
        }
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn a_company_reaches_only_its_own_logo(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let globex = company(&pool, "gil@globex.test").await;
    let bytes = png(1, 1, 0);
    assert_eq!(
        write(&pool, &acme, "image/png", (10, 1), &bytes).await,
        None
    );
    assert_eq!(
        write(&pool, &globex, "image/png", (20, 1), &bytes).await,
        None
    );

    let mut tx = as_actor(&pool, &globex, globex.owner).await;
    let into_acme = sqlx::query(
        "INSERT INTO company_logos (tenant_id, id, content_type, width, height, bytes)
         VALUES ($1, $2, 'image/png', 1, 1, $3)",
    )
    .bind(acme.tenant)
    .bind(Uuid::now_v7())
    .bind(&bytes)
    .execute(&mut *tx)
    .await;
    assert_eq!(sql_state(&into_acme).as_deref(), INSUFFICIENT_PRIVILEGE);
    drop(tx);

    let mut tx = as_actor(&pool, &globex, globex.owner).await;
    let deleted = sqlx::query("DELETE FROM company_logos")
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(deleted.rows_affected(), 1, "only globex's own logo");
    assert_eq!(widths(&pool, &acme).await, [10]);
    assert!(widths(&pool, &globex).await.is_empty());
}
