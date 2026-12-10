//! Transfers through the real router, with one operator per store: the
//! origin sends, both sides follow it, only the destination receives and
//! completes; what never arrives goes back or is written off as lost.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::http::StatusCode;
use sqlx::PgPool;

mod support;

use support::catalog::expect;
use support::inventory::{product_variant, receive};
use support::moves::{
    complete, history, receive_units, show_transfer, sides, transfer, unit_states, where_is,
};
use support::team::get;

fn states(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut list: Vec<(String, String)> = pairs
        .iter()
        .map(|(c, s)| ((*c).to_owned(), (*s).to_owned()))
        .collect();
    list.sort();
    list
}

#[sqlx::test(migrations = "../../migrations")]
async fn units_travel_and_are_confirmed_on_arrival(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &x.natal_op, &x.s.natal, &variant, 2).await;
    let (a, b) = (codes[0].as_str(), codes[1].as_str());
    let id = transfer(&app, &x.natal_op, (&x.s.natal, &x.s.jandu), &[a, b]).await;

    // Both sides see the transfer and the units in transit; nobody else.
    for who in [&x.natal_op, &x.jandu_op] {
        let shown = expect(&show_transfer(&app, who, &id).await, StatusCode::OK);
        assert_eq!(shown["status"], "in_transit");
        assert_eq!(shown["to_store"]["name"], "Janduís");
        assert_eq!(
            unit_states(&shown),
            states(&[(a, "in_transit"), (b, "in_transit")])
        );
        assert_eq!(
            where_is(&app, who, a).await,
            Some(("in_transit".to_owned(), None))
        );
    }
    assert_eq!(
        show_transfer(&app, &x.s.shop.manager, &id).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(where_is(&app, &x.s.shop.manager, a).await, None);

    // Only the destination receives; again is a no-op.
    let refused = receive_units(&app, &x.natal_op, &id, &[a]).await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN, "{}", refused.body);
    assert!(refused.body.contains("Janduís"), "{}", refused.body);
    for _ in 0..2 {
        let shown = expect(
            &receive_units(&app, &x.jandu_op, &id, &[a]).await,
            StatusCode::OK,
        );
        assert_eq!(
            unit_states(&shown),
            states(&[(a, "received"), (b, "in_transit")])
        );
    }
    assert_eq!(
        where_is(&app, &x.jandu_op, a).await,
        Some(("in_stock".to_owned(), Some("Janduís".to_owned())))
    );
    assert_eq!(
        where_is(&app, &x.natal_op, a).await,
        None,
        "it left Natal's scope"
    );
    let shown = expect(&show_transfer(&app, &x.natal_op, &id).await, StatusCode::OK);
    assert_eq!(
        unit_states(&shown),
        states(&[(a, "received"), (b, "in_transit")]),
        "origin still reads the lines"
    );

    // The destination's history names both stores.
    let moves = history(&app, &x.jandu_op, a).await;
    let kinds: Vec<_> = moves.iter().map(|m| m[0].clone().unwrap()).collect();
    assert_eq!(kinds, ["received", "transferred_out", "transferred_in"]);
    assert_eq!(moves[1][1].as_deref(), Some("Natal"));
    assert_eq!(moves[1][2].as_deref(), Some("Janduís"));
    assert_eq!(moves[2][3].as_deref(), Some("transfer"));
}

#[sqlx::test(migrations = "../../migrations")]
async fn completing_returns_what_never_arrived_or_writes_it_off(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &x.natal_op, &x.s.natal, &variant, 4).await;
    let route = (x.s.natal.as_str(), x.s.jandu.as_str());
    let back = transfer(&app, &x.natal_op, route, &[&codes[0], &codes[1]]).await;
    let gone = transfer(&app, &x.natal_op, route, &[&codes[2], &codes[3]]).await;
    expect(
        &receive_units(&app, &x.jandu_op, &back, &[&codes[0]]).await,
        StatusCode::OK,
    );

    let unsaid = complete(&app, &x.jandu_op, &back, None).await;
    assert_eq!(
        unsaid.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        unsaid.body
    );
    let origin = complete(&app, &x.natal_op, &back, Some("return")).await;
    assert_eq!(origin.status, StatusCode::FORBIDDEN, "{}", origin.body);
    let bad = complete(&app, &x.jandu_op, &back, Some("keep")).await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", bad.body);

    let done = expect(
        &complete(&app, &x.jandu_op, &back, Some("return")).await,
        StatusCode::OK,
    );
    assert_eq!(done["status"], "completed");
    assert_eq!(done["missing"], "return");
    assert!(done["completed_by"]["display_name"].is_string());
    let expected = states(&[(&codes[0], "received"), (&codes[1], "returned")]);
    assert_eq!(unit_states(&done), expected);
    assert_eq!(
        where_is(&app, &x.natal_op, &codes[1]).await,
        Some(("in_stock".to_owned(), Some("Natal".to_owned())))
    );
    let last = history(&app, &x.natal_op, &codes[1]).await.pop().unwrap();
    assert_eq!(last[0].as_deref(), Some("transfer_returned"));
    assert_eq!(last[2].as_deref(), Some("Natal"));

    // Completed: read-only.
    let again = complete(&app, &x.jandu_op, &back, Some("lost")).await;
    assert_eq!(again.status, StatusCode::CONFLICT, "{}", again.body);
    let late = receive_units(&app, &x.jandu_op, &back, &[&codes[1]]).await;
    assert_eq!(late.status, StatusCode::CONFLICT, "{}", late.body);

    let lost = expect(
        &complete(&app, &x.jandu_op, &gone, Some("lost")).await,
        StatusCode::OK,
    );
    assert_eq!(lost["missing"], "lost");
    let expected = states(&[(&codes[2], "lost"), (&codes[3], "lost")]);
    assert_eq!(unit_states(&lost), expected);
    assert_eq!(
        where_is(&app, &x.natal_op, &codes[2]).await,
        Some(("written_off".to_owned(), Some("Natal".to_owned())))
    );
    let unit = expect(
        &get(&app, &format!("/stock/units/{}", codes[2]), &x.natal_op).await,
        StatusCode::OK,
    );
    let last = unit["history"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "written_off");
    assert_eq!(last["reason"], "lost");
    assert_eq!(last["reference"]["kind"], "transfer");
    assert_eq!(last["reference"]["id"], gone.as_str());
}

#[sqlx::test(migrations = "../../migrations")]
async fn transfers_are_listed_for_both_sides_with_counts_per_state(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &x.natal_op, &x.s.natal, &variant, 3).await;
    let route = (x.s.natal.as_str(), x.s.jandu.as_str());
    let open = transfer(&app, &x.natal_op, route, &[&codes[0], &codes[1]]).await;
    let closed = transfer(&app, &x.natal_op, route, &[&codes[2]]).await;
    expect(
        &receive_units(&app, &x.jandu_op, &open, &[&codes[0]]).await,
        StatusCode::OK,
    );
    expect(
        &receive_units(&app, &x.jandu_op, &closed, &[&codes[2]]).await,
        StatusCode::OK,
    );
    expect(
        &complete(&app, &x.jandu_op, &closed, None).await,
        StatusCode::OK,
    );

    for who in [&x.natal_op, &x.jandu_op] {
        let page = expect(&get(&app, "/stock/transfers", who).await, StatusCode::OK);
        let ids: Vec<_> = page["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].clone())
            .collect();
        assert_eq!(ids, [closed.as_str(), open.as_str()], "newest first");
        assert_eq!(page["items"][1]["units"]["in_transit"], 1);
        assert_eq!(page["items"][1]["units"]["received"], 1);
        assert_eq!(page["next_cursor"], serde_json::Value::Null);
    }
    let path = format!("/stock/transfers?status=in_transit&store_id={}", x.s.jandu);
    let page = expect(&get(&app, &path, &x.jandu_op).await, StatusCode::OK);
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    let elsewhere = get(
        &app,
        &format!("/stock/transfers?store_id={}", x.s.natal),
        &x.jandu_op,
    )
    .await;
    assert_eq!(elsewhere.status, StatusCode::NOT_FOUND);
    let empty = expect(
        &get(&app, "/stock/transfers", &x.s.shop.manager).await,
        StatusCode::OK,
    );
    assert_eq!(empty["items"].as_array().unwrap().len(), 0);

    let stores = expect(
        &get(&app, "/stock/transfer-destinations", &x.natal_op).await,
        StatusCode::OK,
    );
    let names: Vec<_> = stores
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].clone())
        .collect();
    assert_eq!(
        names,
        ["Janduís", "Natal"],
        "every active store, accessible or not"
    );
}

/// In transit = in neither store's stock; the destination sees it coming.
#[sqlx::test(migrations = "../../migrations")]
async fn stock_views_count_units_in_transit_for_their_destination(pool: PgPool) {
    let app = support::app(pool);
    let x = sides(&app, "acme").await;
    let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
    let codes = receive(&app, &x.natal_op, &x.s.natal, &variant, 3).await;
    transfer(
        &app,
        &x.natal_op,
        (&x.s.natal, &x.s.jandu),
        &[&codes[0], &codes[1]],
    )
    .await;

    let path = format!("/stock/variants/{variant}");
    let owner = expect(&get(&app, &path, &x.s.shop.owner).await, StatusCode::OK);
    let per_store: Vec<_> = owner["stores"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            (
                s["store"]["name"].clone(),
                s["in_stock"].clone(),
                s["in_transit"].clone(),
            )
        })
        .collect();
    assert_eq!(
        per_store,
        [
            ("Janduís".into(), 0.into(), 2.into()),
            ("Natal".into(), 1.into(), 0.into())
        ]
    );

    let overview = expect(
        &get(&app, "/stock/overview", &x.jandu_op).await,
        StatusCode::OK,
    );
    let item = &overview["items"][0];
    assert_eq!(
        (item["in_stock"].clone(), item["in_transit"].clone()),
        (0.into(), 2.into())
    );
    let overview = expect(
        &get(&app, "/stock/overview", &x.natal_op).await,
        StatusCode::OK,
    );
    let item = &overview["items"][0];
    assert_eq!(
        (item["in_stock"].clone(), item["in_transit"].clone()),
        (1.into(), 0.into())
    );
    let stores = expect(&get(&app, "/stores", &x.s.shop.owner).await, StatusCode::OK);
    let counts: Vec<_> = stores
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["unit_count"].clone())
        .collect();
    assert_eq!(counts, [0, 1], "unit_count is stock only");
}
