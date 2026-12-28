//! A stock document's idempotency key answers only the request that made
//! it. The same request again (tomorrow, after its units were sold or
//! received, after the store was archived) is that document; any other one
//! is a 409 naming it. Answering "recorded" to a request nobody recorded
//! lost what the second one carried (2026-12-27, seen first with sales).

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup or a missing JSON field must fail the test"
)]

use axum::Router;
use axum::http::StatusCode;
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Month;
use uuid::Uuid;

mod support;

use support::catalog::{act, expect, id_of, post};
use support::client::Reply;
use support::inventory::{
    app_at, codes_of, create_store, entry_body, post_entry, product_variant, receive, utc,
    write_off, write_off_body,
};
use support::moves::{Sides, close, complete, receive_units, send_transfer, sides, transfer_body};
use support::replays::{
    Change, assert_every_property, at_the_insert, changed, detail, taken, taken_unseen,
};
use support::team::get;

const COUNTS: &str = "/stock/counts";

struct Setup {
    app: Router,
    next_day: Router,
    x: Sides,
    variant: String,
}

impl Setup {
    async fn new(pool: PgPool) -> Self {
        let app = app_at(pool.clone(), utc(2026, Month::December, 25, (15, 0, 0)));
        let next_day = app_at(pool, utc(2026, Month::December, 26, (15, 0, 0)));
        let x = sides(&app, "acme").await;
        let variant = product_variant(&app, &x.s.shop.owner, "Kaiak", 15990).await;
        Self {
            app,
            next_day,
            x,
            variant,
        }
    }

    fn owner(&self) -> &str {
        &self.x.s.shop.owner
    }

    async fn units(&self, store: &str, count: i64) -> Vec<String> {
        receive(&self.app, self.owner(), store, &self.variant, count).await
    }

    async fn archive(&self, store: &str) {
        let path = format!("/stores/{store}/archive");
        expect(&act(&self.app, self.owner(), &path).await, StatusCode::OK);
    }

    /// How many the owner, who sees every store, finds at `path`.
    async fn listed(&self, path: &str) -> usize {
        let page = expect(&get(&self.app, path, self.owner()).await, StatusCode::OK);
        page["items"].as_array().unwrap().len()
    }

    /// Each of `changes` sent as the owner (who reaches every store, so
    /// nothing else could refuse her) is told what the key made.
    async fn all_refused(&self, path: &str, changes: &[Change], says: &str) {
        for (_, field, body) in changes {
            let reply = post(&self.app, self.owner(), path, body.clone()).await;
            assert_eq!(reply.status, StatusCode::CONFLICT, "{field} {}", reply.body);
            assert_eq!(detail(&reply), says, "{field}");
        }
    }

    /// Two requests at once, held at the insert into `table`.
    async fn race(&self, pool: &PgPool, (path, table): (&str, &str), bodies: [Value; 2]) -> Race {
        let requests = bodies.map(|body| {
            let (app, cookie, path) = (self.app.clone(), self.owner().to_owned(), path.to_owned());
            async move { post(&app, &cookie, &path, body).await }
        });
        let [a, b] = at_the_insert(pool, table, requests).await;
        let first_won = a.status == StatusCode::CREATED;
        let (won, lost) = if first_won { (a, b) } else { (b, a) };
        Race {
            made: expect(&won, StatusCode::CREATED),
            lost,
            first_won,
        }
    }
}

struct Race {
    made: Value,
    lost: Reply,
    first_won: bool,
}

/// Two lines: 3 of a lot with expiry, 2 of another without.
fn two_lines(setup: &Setup, other: &str) -> Value {
    let mut body = entry_body(&setup.x.s.natal, &setup.variant, 3, Some("2027-03-31"));
    let second = json!({ "variant_id": other, "quantity": 2, "unit_cost_cents": 1000 });
    body["items"].as_array_mut().unwrap().push(second);
    body
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_entry_again_is_the_entry_with_its_labels(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let malbec = product_variant(app, setup.owner(), "Malbec", 9990).await;
    let body = two_lines(&setup, &malbec);
    let made = expect(
        &post_entry(app, &s.shop.operator, body.clone()).await,
        StatusCode::CREATED,
    );

    // The same thing in other words.
    let mut reworded = changed(&body, "/kind", json!("purchase"));
    reworded["note"] = json!("  Pedido Natura 123 ");
    reworded["items"][0]["lot_code"] = json!(" L1 ");
    // Its units left (some moved, the rest written off) and the store was
    // archived: the first answer is still what a repeat needs.
    let codes = codes_of(&made);
    let codes: Vec<&str> = codes.iter().map(String::as_str).collect();
    let sent = transfer_body(&s.natal, &s.jandu, &codes[..2]);
    let sent = expect(
        &send_transfer(app, setup.owner(), sent).await,
        StatusCode::CREATED,
    );
    let sent = complete(app, setup.owner(), &id_of(&sent), Some("lost")).await;
    expect(&sent, StatusCode::OK);
    let gone = write_off_body(&s.natal, &codes[2..], "lost");
    expect(
        &write_off(app, setup.owner(), gone).await,
        StatusCode::CREATED,
    );
    setup.archive(&s.natal).await;
    for (app, repeat) in [(app, &body), (app, &reworded), (&setup.next_day, &body)] {
        let again = post_entry(app, &s.shop.operator, repeat.clone()).await;
        assert_eq!(expect(&again, StatusCode::OK), made);
    }
    assert_eq!(setup.listed("/stock/entries").await, 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_entry_with_the_key_is_refused_naming_the_first(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let malbec = product_variant(app, setup.owner(), "Malbec", 9990).await;
    let body = two_lines(&setup, &malbec);
    let made = expect(
        &post_entry(app, &s.shop.operator, body.clone()).await,
        StatusCode::CREATED,
    );
    let on = |at: &str, value: Value| changed(&body, at, value);
    let (entry, item) = ("CreateEntryRequest", "EntryItemRequest");
    let mut swapped = body.clone();
    swapped["items"].as_array_mut().unwrap().swap(0, 1);
    let mut fewer = body.clone();
    fewer["items"].as_array_mut().unwrap().pop();
    let mut more = body.clone();
    let again = more["items"][0].clone();
    more["items"].as_array_mut().unwrap().push(again);
    let changes: Vec<Change> = vec![
        (entry, "store_id", on("/store_id", json!(s.jandu))),
        (entry, "kind", on("/kind", json!("opening"))),
        (entry, "note", on("/note", json!("Outro pedido"))),
        (entry, "note", on("/note", Value::Null)),
        (entry, "items", swapped),
        (entry, "items", fewer),
        (entry, "items", more),
        (item, "variant_id", on("/items/0/variant_id", json!(malbec))),
        (item, "lot_code", on("/items/0/lot_code", json!("L2"))),
        (item, "lot_code", on("/items/0/lot_code", Value::Null)),
        (
            item,
            "expires_on",
            on("/items/0/expires_on", json!("2027-04-30")),
        ),
        (item, "expires_on", on("/items/0/expires_on", Value::Null)),
        (item, "quantity", on("/items/0/quantity", json!(4))),
        (
            item,
            "unit_cost_cents",
            on("/items/1/unit_cost_cents", json!(1001)),
        ),
    ];

    let says = taken(&body, "entry", &id_of(&made));
    setup.all_refused("/stock/entries", &changes, &says).await;
    assert_every_property(&[entry, item], &changes);

    assert_eq!(setup.listed("/stock/entries").await, 1);
    // The rest goes with a key of its own, even word for word the same.
    let fresh = on("/idempotency_key", json!(Uuid::now_v7()));
    expect(
        &post_entry(app, &s.shop.operator, fresh).await,
        StatusCode::CREATED,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_entries_racing_for_one_key_make_one(pool: PgPool) {
    let setup = Setup::new(pool.clone()).await;
    let first = entry_body(&setup.x.s.natal, &setup.variant, 2, None);
    let second = changed(&first, "/items/0/quantity", json!(5));
    let at = ("/stock/entries", "stock_entries");

    let race = setup.race(&pool, at, [first.clone(), second]).await;

    assert_eq!(race.lost.status, StatusCode::CONFLICT, "{}", race.lost.body);
    let says = taken(&first, "entry", &id_of(&race.made));
    assert_eq!(detail(&race.lost), says);
    let units = codes_of(&race.made).len();
    assert_eq!(units, if race.first_won { 2 } else { 5 });
    assert_eq!(setup.listed("/stock/entries").await, 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn the_same_transfer_again_is_the_transfer_as_it_is_now(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let codes = setup.units(&s.natal, 2).await;
    let body = transfer_body(&s.natal, &s.jandu, &[&codes[0], &codes[1]]);
    let made = expect(
        &send_transfer(app, &setup.x.natal_op, body.clone()).await,
        StatusCode::CREATED,
    );
    let id = id_of(&made);
    let qr = format!("SS1:{}", codes[0].to_lowercase());
    let reworded = changed(&body, "/unit_codes", json!([codes[1], qr]));
    let reworded = changed(&reworded, "/note", json!(" Reposição "));
    for repeat in [&body, &reworded] {
        let again = send_transfer(app, &setup.x.natal_op, repeat.clone()).await;
        assert_eq!(expect(&again, StatusCode::OK), made);
    }

    // One arrived, the other went back; then both stores emptied and closed.
    expect(
        &receive_units(app, &setup.x.jandu_op, &id, &[&codes[0]]).await,
        StatusCode::OK,
    );
    let done = complete(app, &setup.x.jandu_op, &id, Some("return")).await;
    let done = expect(&done, StatusCode::OK);
    for (store, code) in [(&s.jandu, &codes[0]), (&s.natal, &codes[1])] {
        let gone = write_off_body(store, &[code], "lost");
        expect(
            &write_off(app, setup.owner(), gone).await,
            StatusCode::CREATED,
        );
        setup.archive(store).await;
    }
    for app in [app, &setup.next_day] {
        let again = send_transfer(app, &setup.x.natal_op, body.clone()).await;
        assert_eq!(expect(&again, StatusCode::OK), done);
    }
    assert_eq!(setup.listed("/stock/transfers").await, 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_transfer_with_the_key_is_refused_naming_the_first(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let codes = setup.units(&s.natal, 3).await;
    let caico = create_store(app, setup.owner(), "Caicó").await;
    let body = transfer_body(&s.natal, &s.jandu, &[&codes[0], &codes[1]]);
    let made = expect(
        &send_transfer(app, &setup.x.natal_op, body.clone()).await,
        StatusCode::CREATED,
    );
    let on = |at: &str, value: Value| changed(&body, at, value);
    let transfer = "CreateTransferRequest";
    let changes: Vec<Change> = vec![
        (
            transfer,
            "from_store_id",
            on("/from_store_id", json!(caico)),
        ),
        (transfer, "to_store_id", on("/to_store_id", json!(caico))),
        (transfer, "unit_codes", on("/unit_codes", json!([codes[0]]))),
        (
            transfer,
            "unit_codes",
            on("/unit_codes", json!([codes[0], codes[2]])),
        ),
        (transfer, "unit_codes", on("/unit_codes", json!(codes))),
        (transfer, "note", on("/note", Value::Null)),
        (transfer, "note", on("/note", json!("Outra"))),
    ];

    let says = taken(&body, "transfer", &id_of(&made));
    setup.all_refused("/stock/transfers", &changes, &says).await;
    assert_every_property(&[transfer], &changes);

    assert_eq!(setup.listed("/stock/transfers").await, 1);
    let left = transfer_body(&s.natal, &s.jandu, &[&codes[2]]);
    expect(
        &send_transfer(app, &setup.x.natal_op, left).await,
        StatusCode::CREATED,
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_transfers_racing_for_one_key_make_one(pool: PgPool) {
    let setup = Setup::new(pool.clone()).await;
    let s = &setup.x.s;
    let codes = setup.units(&s.natal, 2).await;
    let first = transfer_body(&s.natal, &s.jandu, &[&codes[0]]);
    let second = changed(&first, "/unit_codes", json!([codes[1]]));
    let at = ("/stock/transfers", "transfers");

    let race = setup.race(&pool, at, [first.clone(), second]).await;

    assert_eq!(race.lost.status, StatusCode::CONFLICT, "{}", race.lost.body);
    let says = taken(&first, "transfer", &id_of(&race.made));
    assert_eq!(detail(&race.lost), says);
    let sent = usize::from(!race.first_won);
    assert_eq!(race.made["units"][0]["code"], json!(codes[sent]));
    assert_eq!(setup.listed("/stock/transfers").await, 1);
}

/// The same request twice at once (a retry while the first still runs).
#[sqlx::test(migrations = "../../migrations")]
async fn a_repeat_in_flight_is_answered_with_the_one_document(pool: PgPool) {
    let setup = Setup::new(pool.clone()).await;
    let s = &setup.x.s;
    let codes = setup.units(&s.natal, 2).await;
    let entry = entry_body(&s.natal, &setup.variant, 2, None);
    let transfer = transfer_body(&s.natal, &s.jandu, &[&codes[0]]);
    let gone = write_off_body(&s.natal, &[&codes[1]], "lost");
    let count = json!({ "store_id": s.jandu, "idempotency_key": Uuid::now_v7() });
    for (at, body) in [
        (("/stock/entries", "stock_entries"), entry),
        (("/stock/transfers", "transfers"), transfer),
        (("/stock/write-offs", "write_offs"), gone),
        ((COUNTS, "stock_counts"), count),
    ] {
        let race = setup.race(&pool, at, [body.clone(), body]).await;
        assert_eq!(expect(&race.lost, StatusCode::OK), race.made, "{}", at.0);
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_write_offs_key_answers_only_its_request(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let codes = setup.units(&s.natal, 3).await;
    let mut body = write_off_body(&s.natal, &[&codes[0], &codes[1]], "other");
    body["note"] = json!("caiu no chão");
    let made = expect(
        &write_off(app, &setup.x.natal_op, body.clone()).await,
        StatusCode::CREATED,
    );
    let on = |at: &str, value: Value| changed(&body, at, value);
    let write_offs = "CreateWriteOffRequest";
    let changes: Vec<Change> = vec![
        (write_offs, "store_id", on("/store_id", json!(s.jandu))),
        (
            write_offs,
            "unit_codes",
            on("/unit_codes", json!([codes[0]])),
        ),
        (write_offs, "unit_codes", on("/unit_codes", json!(codes))),
        (write_offs, "reason", on("/reason", json!("lost"))),
        (write_offs, "note", on("/note", json!("quebrou"))),
    ];

    let says = taken(&body, "write-off", &id_of(&made));
    setup
        .all_refused("/stock/write-offs", &changes, &says)
        .await;
    assert_every_property(&[write_offs], &changes);

    // The third unit is still there; with it gone too, the store closes and
    // the first request still finds its write-off.
    let last = write_off_body(&s.natal, &[&codes[2]], "lost");
    expect(
        &write_off(app, &setup.x.natal_op, last).await,
        StatusCode::CREATED,
    );
    setup.archive(&s.natal).await;
    let reworded = changed(&body, "/unit_codes", json!([codes[1], codes[0]]));
    for (app, repeat) in [(app, &reworded), (&setup.next_day, &body)] {
        let again = write_off(app, &setup.x.natal_op, repeat.clone()).await;
        assert_eq!(expect(&again, StatusCode::OK), made);
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn a_counts_key_answers_only_its_request(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let body =
        json!({ "store_id": s.natal, "idempotency_key": Uuid::now_v7(), "note": "Dezembro" });
    let made = expect(
        &post(app, &setup.x.natal_op, COUNTS, body.clone()).await,
        StatusCode::CREATED,
    );
    let id = id_of(&made);
    let on = |at: &str, value: Value| changed(&body, at, value);
    let count = "CreateCountRequest";
    let changes: Vec<Change> = vec![
        (count, "store_id", on("/store_id", json!(s.jandu))),
        (count, "note", on("/note", json!("Janeiro"))),
        (count, "note", on("/note", Value::Null)),
    ];

    setup
        .all_refused(COUNTS, &changes, &taken(&body, "count", &id))
        .await;
    assert_every_property(&[count], &changes);

    expect(
        &close(app, &setup.x.natal_op, &id, "keep", false).await,
        StatusCode::OK,
    );
    setup.archive(&s.natal).await;
    for app in [app, &setup.next_day] {
        let again = post(app, &setup.x.natal_op, COUNTS, body.clone()).await;
        let again = expect(&again, StatusCode::OK);
        assert_eq!(
            (&again["id"], &again["status"]),
            (&json!(id), &json!("closed"))
        );
    }
    assert_eq!(setup.listed(COUNTS).await, 1);
}

/// Documents of a store the caller can't access: their ids are not theirs
/// to know, nor that the content was the same.
#[sqlx::test(migrations = "../../migrations")]
async fn a_key_taken_in_another_store_names_nothing(pool: PgPool) {
    let setup = Setup::new(pool).await;
    let (app, s) = (&setup.app, &setup.x.s);
    let there = setup.units(&s.jandu, 1).await;
    let here = setup.units(&s.natal, 1).await;
    let key =
        |body: Value, of: &Value| changed(&body, "/idempotency_key", of["idempotency_key"].clone());
    let entry = entry_body(&s.jandu, &setup.variant, 1, None);
    let gone = write_off_body(&s.jandu, &[&there[0]], "lost");
    let count = json!({ "store_id": s.jandu, "idempotency_key": Uuid::now_v7() });
    let hers = [
        key(entry_body(&s.natal, &setup.variant, 1, None), &entry),
        key(write_off_body(&s.natal, &[&here[0]], "lost"), &gone),
        changed(&count, "/store_id", json!(s.natal)),
    ];
    let paths = ["/stock/entries", "/stock/write-offs", COUNTS];
    for ((path, theirs), hers) in paths.into_iter().zip([entry, gone, count]).zip(hers) {
        let made = post(app, &setup.x.jandu_op, path, theirs.clone()).await;
        expect(&made, StatusCode::CREATED);
        let reply = post(app, &setup.x.natal_op, path, hers).await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{path} {}", reply.body);
        assert_eq!(detail(&reply), taken_unseen(&theirs), "{path}");
        // The very same request, from someone who can't see the store: 404,
        // as for any store that isn't theirs.
        let same = post(app, &setup.x.natal_op, path, theirs).await;
        assert_eq!(same.status, StatusCode::NOT_FOUND, "{path} {}", same.body);
    }
}
