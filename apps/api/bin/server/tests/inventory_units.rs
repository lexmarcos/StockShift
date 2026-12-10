//! Unit lookup and write-offs through the real router: codes as scanned or
//! typed, history, expiry against the injected clock, idempotent and
//! concurrent write-offs, and every refusal naming the unit.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Month;

mod support;

use support::catalog::expect;
use support::inventory::{
    app_at, entry_body, post_entry, product_variant, put, receive, stores, unit, utc, write_off,
    write_off_body,
};

#[sqlx::test(migrations = "../../migrations")]
async fn a_unit_is_found_by_its_code_scanned_or_typed(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let code = receive(&app, &s.shop.operator, &s.natal, &variant, 1)
        .await
        .remove(0);
    put(
        &app,
        &s.shop.owner,
        &format!("/stores/{}/prices/{variant}", s.natal),
        json!({ "sale_price_cents": 14990 }),
    )
    .await;

    for raw in [
        code.clone(),
        format!("SS1:{code}"),
        format!("ss1:{}", code.to_lowercase()),
    ] {
        let found = expect(&unit(&app, &s.shop.seller, &raw).await, StatusCode::OK);
        assert_eq!(found["code"], code.as_str(), "{raw}");
    }
    let found = expect(&unit(&app, &s.shop.seller, &code).await, StatusCode::OK);
    assert_eq!(found["status"], "in_stock");
    assert_eq!(found["store"]["name"], "Natal");
    assert_eq!(
        found["cost_cents"],
        Value::Null,
        "a seller lacks costs.view (0019)"
    );
    let seen = expect(&unit(&app, &s.shop.operator, &code).await, StatusCode::OK);
    assert_eq!(seen["cost_cents"], 4990);
    assert_eq!(found["sale_price_cents"], 14990, "Natal's override");
    assert_eq!(found["variant"]["product"]["name"], "Kaiak");
    assert_eq!(found["lot"]["code"], "L1");
    assert_eq!(found["expired"], false);
    let history = found["history"].as_array().unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0]["kind"], "received");
    assert_eq!(history[0]["to_store"]["name"], "Natal");
    assert_eq!(history[0]["reference"]["kind"], "entry");
    assert_eq!(history[0]["note"], "Pedido Natura 123");
}

/// Malformed or mistyped (check character) → 422; unknown, another store
/// or another company → the same 404.
#[sqlx::test(migrations = "../../migrations")]
async fn bad_codes_are_422_and_unreachable_units_404(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let jandu = receive(&app, &s.shop.operator, &s.jandu, &variant, 1)
        .await
        .remove(0);
    let other = stores(&app, "other").await;
    let other_variant = product_variant(&app, &other.shop.owner, "Kaiak", 15990).await;
    let foreign = receive(&app, &other.shop.operator, &other.natal, &other_variant, 1)
        .await
        .remove(0);

    for raw in ["7K3QX9A", "7K3QX9", "SS2:7K3QX9M", "0O1IL23"] {
        let reply = unit(&app, &s.shop.seller, raw).await;
        assert_eq!(
            reply.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{raw}: {}",
            reply.body
        );
    }
    for raw in ["7K3QX9M", jandu.as_str(), foreign.as_str()] {
        let reply = unit(&app, &s.shop.seller, raw).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{raw}: {}", reply.body);
    }
    assert_eq!(
        unit(&app, &s.shop.operator, &jandu).await.status,
        StatusCode::OK
    );
}

/// Expired = the lot's expiry is before today in America/Fortaleza, with
/// "today" from the injected clock.
#[sqlx::test(migrations = "../../migrations")]
async fn expiry_follows_the_clock_in_fortaleza(pool: PgPool) {
    let cases = [
        (utc(2027, Month::April, 1, (2, 59, 59)), false), // still 31 March there
        (utc(2027, Month::April, 1, (3, 0, 0)), true),
    ];
    let mut codes = Vec::new();
    for (index, (now, expired)) in cases.into_iter().enumerate() {
        let app = app_at(pool.clone(), now);
        if index == 0 {
            let s = stores(&app, "acme").await;
            let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
            let body = entry_body(&s.natal, &variant, 1, Some("2027-03-31"));
            let entry = expect(
                &post_entry(&app, &s.shop.operator, body).await,
                StatusCode::CREATED,
            );
            codes.push((
                s.shop.owner.clone(),
                entry["items"][0]["unit_codes"][0]
                    .as_str()
                    .unwrap()
                    .to_owned(),
            ));
        }
        let (cookie, code) = &codes[0];
        let found = expect(&unit(&app, cookie, code).await, StatusCode::OK);
        assert_eq!(found["expired"], expired, "{now}");
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_write_off_takes_units_out_with_its_reason(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &s.shop.operator, &s.natal, &variant, 3).await;
    let mut body = write_off_body(
        &s.natal,
        &[&format!("SS1:{}", codes[0]), &codes[1]],
        "other",
    );

    let no_note = write_off(&app, &s.shop.operator, body.clone()).await;
    assert_eq!(
        no_note.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        no_note.body
    );
    body["note"] = json!("caiu no chão");
    let created = expect(
        &write_off(&app, &s.shop.operator, body.clone()).await,
        StatusCode::CREATED,
    );
    let replayed = expect(
        &write_off(&app, &s.shop.operator, body.clone()).await,
        StatusCode::OK,
    );

    assert_eq!(replayed, created);
    assert_eq!(created["reason"], "other");
    let mut taken: Vec<&str> = vec![&codes[0], &codes[1]];
    taken.sort();
    assert_eq!(
        created["units"],
        json!(
            taken
                .iter()
                .map(|c| json!({ "code": c }))
                .collect::<Vec<_>>()
        )
    );
    let gone = expect(&unit(&app, &s.shop.seller, &codes[0]).await, StatusCode::OK);
    assert_eq!(gone["status"], "written_off");
    assert_eq!(
        gone["store"]["name"], "Natal",
        "it keeps the store it left from"
    );
    let last = gone["history"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(
        (
            last["kind"].clone(),
            last["reason"].clone(),
            last["note"].clone()
        ),
        (json!("written_off"), json!("other"), json!("caiu no chão"))
    );
    assert_eq!(last["from_store"]["name"], "Natal");
    assert_eq!(last["reference"]["id"], created["id"]);
    let stores_list = expect(
        &support::team::get(&app, "/stores", &s.shop.owner).await,
        StatusCode::OK,
    );
    assert_eq!(stores_list[1]["unit_count"], 1);
}

/// Each refusal is a 409 naming the unit and why, and writes nothing.
#[sqlx::test(migrations = "../../migrations")]
async fn units_not_in_stock_in_that_store_are_refused_by_name(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let natal = receive(&app, &s.shop.operator, &s.natal, &variant, 2).await;
    let jandu = receive(&app, &s.shop.operator, &s.jandu, &variant, 1).await;
    expect(
        &write_off(
            &app,
            &s.shop.operator,
            write_off_body(&s.natal, &[&natal[0]], "damaged"),
        )
        .await,
        StatusCode::CREATED,
    );

    let cases = [
        (
            vec![natal[1].as_str(), natal[0].as_str()],
            format!(
                "unit {} can't be written off: already written off",
                natal[0]
            ),
        ),
        (
            vec![natal[1].as_str(), jandu[0].as_str()],
            format!("unit {} can't be written off: in another store", jandu[0]),
        ),
    ];
    for (codes, message) in cases {
        let reply = write_off(
            &app,
            &s.shop.operator,
            write_off_body(&s.natal, &codes, "lost"),
        )
        .await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
        assert_eq!(reply.json()["detail"], message.as_str());
    }
    let unknown = write_off(
        &app,
        &s.shop.operator,
        write_off_body(&s.natal, &["7K3QX9M"], "lost"),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND, "{}", unknown.body);
    let seller = write_off(
        &app,
        &s.shop.seller,
        write_off_body(&s.natal, &[&natal[1]], "lost"),
    )
    .await;
    assert_eq!(seller.status, StatusCode::FORBIDDEN);
    let repeated = write_off(
        &app,
        &s.shop.operator,
        write_off_body(&s.natal, &[&natal[1], &natal[1]], "lost"),
    )
    .await;
    assert_eq!(repeated.status, StatusCode::UNPROCESSABLE_ENTITY);
    let still = expect(&unit(&app, &s.shop.seller, &natal[1]).await, StatusCode::OK);
    assert_eq!(
        still["status"], "in_stock",
        "refused write-offs took nothing"
    );
}

/// Two write-offs (different keys) of the same unit at once: one 201, one
/// 409; overlapping sets in opposite order don't deadlock.
#[sqlx::test(migrations = "../../migrations")]
async fn concurrent_write_offs_take_each_unit_once(pool: PgPool) {
    let app = support::app(pool);
    let s = stores(&app, "acme").await;
    let variant = product_variant(&app, &s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &s.shop.operator, &s.natal, &variant, 2).await;
    let orders = [
        [codes[0].clone(), codes[1].clone()],
        [codes[1].clone(), codes[0].clone()],
    ];
    let handles: Vec<_> = orders
        .into_iter()
        .cycle()
        .take(6)
        .map(|order| {
            let (app, cookie, store) = (app.clone(), s.shop.operator.clone(), s.natal.clone());
            tokio::spawn(async move {
                let codes: Vec<&str> = order.iter().map(String::as_str).collect();
                write_off(&app, &cookie, write_off_body(&store, &codes, "lost")).await
            })
        })
        .collect();
    let mut statuses = Vec::new();
    for handle in handles {
        let reply = handle.await.unwrap();
        statuses.push((reply.status, reply.body));
    }
    let created = statuses
        .iter()
        .filter(|(status, _)| *status == StatusCode::CREATED)
        .count();
    assert_eq!(created, 1, "{statuses:?}");
    assert!(
        statuses
            .iter()
            .all(|(status, _)| *status == StatusCode::CREATED || *status == StatusCode::CONFLICT),
        "{statuses:?}"
    );
    let found: Value = expect(&unit(&app, &s.shop.owner, &codes[0]).await, StatusCode::OK);
    let write_offs = found["history"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["kind"] == "written_off")
        .count();
    assert_eq!(write_offs, 1);
}
