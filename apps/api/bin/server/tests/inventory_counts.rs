//! Stock counts through the real router: one open per store, scans of any
//! company unit, missing/unexpected against the stock now, and a closing
//! that writes off or keeps the missing and brings back what it may.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use sqlx::PgPool;

mod support;

use support::catalog::expect;
use support::inventory::{product_variant, receive, write_off, write_off_body};
use support::moves::{close, codes_in, count, open_count, scan, sides, transfer, where_is};
use support::team::get;

fn sorted(mut list: Vec<String>) -> Vec<String> {
    list.sort();
    list
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_count_compares_scans_with_the_stock_now(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let here = receive(&app, &x.natal_op, &x.s.natal, &variant, 3).await;
    let there = receive(&app, &x.jandu_op, &x.s.jandu, &variant, 2).await;
    expect(
        &write_off(
            &app,
            &x.jandu_op,
            write_off_body(&x.s.jandu, &[&there[1]], "gift"),
        )
        .await,
        StatusCode::CREATED,
    );
    let id = count(&app, &x.natal_op, &x.s.natal).await;

    let progress = expect(
        &scan(&app, &x.natal_op, &id, &[&here[0], &there[0], &there[1]]).await,
        StatusCode::OK,
    );
    assert_eq!(progress["scanned_count"], 3);
    assert_eq!(progress["expected_count"], 3);
    assert_eq!(progress["missing_count"], 2);
    assert_eq!(progress["unexpected_count"], 2);
    let verdicts: Vec<_> = progress["scanned"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            (
                s["unit"]["code"].clone(),
                s["expected"].clone(),
                s["why"].clone(),
            )
        })
        .collect();
    assert_eq!(
        verdicts,
        [
            (here[0].clone().into(), true.into(), serde_json::Value::Null),
            (there[0].clone().into(), false.into(), "other_store".into()),
            (there[1].clone().into(), false.into(), "written_off".into()),
        ],
        "units of a store the counter can't see are still reported"
    );
    // Twice is a no-op; scanned as QR payload too.
    let again = expect(
        &scan(&app, &x.natal_op, &id, &[&format!("SS1:{}", here[0])]).await,
        StatusCode::OK,
    );
    assert_eq!(again["scanned_count"], 3);

    // A sale or transfer during the count changes the expectation.
    transfer(&app, &x.natal_op, (&x.s.natal, &x.s.jandu), &[&here[2]]).await;
    let shown = expect(
        &get(&app, &format!("/stock/counts/{id}"), &x.natal_op).await,
        StatusCode::OK,
    );
    assert_eq!(shown["status"], "open");
    assert_eq!(shown["expected_count"], 2);
    assert_eq!(codes_in(&shown["missing"]), [here[1].clone()]);
    let unexpected = sorted(codes_in(&shown["unexpected"]));
    assert_eq!(
        unexpected,
        sorted(vec![
            format!("{}:other_store", there[0]),
            format!("{}:written_off", there[1])
        ])
    );
    assert_eq!(shown["missing"][0]["variant"]["product"]["name"], "Kaiak");
    assert_eq!(shown["closing"], serde_json::Value::Null);

    for (raw, status) in [
        ("7K3QX9A", StatusCode::UNPROCESSABLE_ENTITY),
        ("7K3QX9M", StatusCode::NOT_FOUND),
    ] {
        let reply = scan(&app, &x.natal_op, &id, &[raw]).await;
        assert_eq!(reply.status, status, "{raw}: {}", reply.body);
    }
    assert_eq!(
        get(&app, &format!("/stock/counts/{id}"), &x.jandu_op)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        scan(&app, &x.jandu_op, &id, &[&here[0]]).await.status,
        StatusCode::NOT_FOUND
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn one_open_count_per_store_and_the_same_key_is_one_count(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let first = expect(
        &open_count(&app, &x.natal_op, &x.s.natal).await,
        StatusCode::CREATED,
    );
    let second = open_count(&app, &x.s.shop.owner, &x.s.natal).await;
    let detail = expect(&second, StatusCode::CONFLICT)["detail"].clone();
    let id = first["id"].as_str().unwrap();
    assert!(detail.as_str().unwrap().contains(id), "{detail}");
    expect(
        &open_count(&app, &x.jandu_op, &x.s.jandu).await,
        StatusCode::CREATED,
    );
    assert_eq!(
        open_count(&app, &x.jandu_op, &x.s.natal).await.status,
        StatusCode::NOT_FOUND
    );

    let body =
        serde_json::json!({ "store_id": x.s.natal, "idempotency_key": uuid::Uuid::now_v7() });
    let path = "/stock/counts";
    let created = support::catalog::post(&app, &x.natal_op, path, body.clone()).await;
    assert_eq!(
        created.status,
        StatusCode::CONFLICT,
        "Natal has one open already"
    );
    expect(
        &close(&app, &x.natal_op, id, "keep", false).await,
        StatusCode::OK,
    );
    let created = expect(
        &support::catalog::post(&app, &x.natal_op, path, body.clone()).await,
        StatusCode::CREATED,
    );
    let replay = expect(
        &support::catalog::post(&app, &x.natal_op, path, body).await,
        StatusCode::OK,
    );
    assert_eq!(created["id"], replay["id"]);

    let page = expect(
        &get(&app, "/stock/counts?status=closed", &x.natal_op).await,
        StatusCode::OK,
    );
    let ids: Vec<_> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].clone())
        .collect();
    assert_eq!(ids, [id]);
    let page = expect(
        &get(&app, "/stock/counts", &x.natal_op).await,
        StatusCode::OK,
    );
    assert_eq!(
        page["items"].as_array().unwrap().len(),
        2,
        "Janduís' count is not Natal's"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn closing_writes_off_the_missing_and_brings_back_what_it_may(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let here = receive(&app, &x.natal_op, &x.s.natal, &variant, 2).await;
    let there = receive(&app, &x.jandu_op, &x.s.jandu, &variant, 2).await;
    // The shop's operator works in both stores; the Natal operator only here.
    let both = count(&app, &x.s.shop.operator, &x.s.natal).await;
    expect(
        &scan(&app, &x.s.shop.operator, &both, &[&here[0], &there[0]]).await,
        StatusCode::OK,
    );
    let closed = expect(
        &close(&app, &x.s.shop.operator, &both, "write_off", true).await,
        StatusCode::OK,
    );
    assert_eq!(closed["status"], "closed");
    assert_eq!(closed["closing"]["missing"], "write_off");
    assert_eq!(closed["closing"]["bring_here"], true);
    assert_eq!(
        codes_in(&closed["missing"]),
        [here[1].clone()],
        "the outcome as it closed"
    );
    assert_eq!(
        codes_in(&closed["unexpected"]),
        [format!("{}:other_store", there[0])]
    );

    let natal = Some("Natal".to_owned());
    assert_eq!(
        where_is(&app, &x.natal_op, &there[0]).await,
        Some(("in_stock".to_owned(), natal.clone()))
    );
    assert_eq!(
        where_is(&app, &x.natal_op, &here[1]).await,
        Some(("written_off".to_owned(), natal.clone()))
    );
    let unit = expect(
        &get(&app, &format!("/stock/units/{}", here[1]), &x.natal_op).await,
        StatusCode::OK,
    );
    let last = unit["history"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(
        (last["kind"].clone(), last["reason"].clone()),
        ("written_off".into(), "lost".into())
    );
    assert_eq!(last["reference"]["id"], both.as_str());
    let unit = expect(
        &get(&app, &format!("/stock/units/{}", there[0]), &x.natal_op).await,
        StatusCode::OK,
    );
    let last = unit["history"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "count_adjusted");
    assert_eq!(last["from_store"]["name"], "Janduís");
    assert_eq!(last["to_store"]["name"], "Natal");

    // Read-only now; the recorded outcome doesn't drift with the stock.
    assert_eq!(
        scan(&app, &x.s.shop.operator, &both, &[&here[0]])
            .await
            .status,
        StatusCode::CONFLICT
    );
    assert_eq!(
        close(&app, &x.s.shop.operator, &both, "keep", false)
            .await
            .status,
        StatusCode::CONFLICT
    );
    let shown = expect(
        &get(&app, &format!("/stock/counts/{both}"), &x.natal_op).await,
        StatusCode::OK,
    );
    assert_eq!(shown["missing"], closed["missing"]);
    assert_eq!(shown["expected_count"], closed["expected_count"]);

    // Natal only: a Janduís unit scanned here is reported, never moved.
    let mine = count(&app, &x.natal_op, &x.s.natal).await;
    expect(
        &scan(&app, &x.natal_op, &mine, &[&there[1]]).await,
        StatusCode::OK,
    );
    let kept = expect(
        &close(&app, &x.natal_op, &mine, "keep", true).await,
        StatusCode::OK,
    );
    assert_eq!(
        codes_in(&kept["unexpected"]),
        [format!("{}:other_store", there[1])]
    );
    let janduis = Some(("in_stock".to_owned(), Some("Janduís".to_owned())));
    assert_eq!(where_is(&app, &x.jandu_op, &there[1]).await, janduis);
    assert_eq!(
        where_is(&app, &x.natal_op, &here[0]).await,
        Some(("in_stock".to_owned(), natal)),
        "kept"
    );
    let bad = close(
        &app,
        &x.natal_op,
        &count(&app, &x.natal_op, &x.s.natal).await,
        "lost",
        false,
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
}
