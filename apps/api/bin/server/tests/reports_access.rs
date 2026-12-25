//! Who reads the reports: `reports.view` opens them, `costs.view` shows the
//! costs and profits in them and allows ordering by profit, and the rows are
//! those of the reader's stores and company. Every report is walked.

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

mod support;

use support::catalog::{expect, id_of, owner_only, post};
use support::inventory::{app_at, receive, set_members, stores, utc, write_off, write_off_body};
use support::reports::{every_report, receive_at, report, sell_on};
use support::sales::{Shop, sales_shop};
use support::team::{get, join, my_id};

const MARCH: [&str; 2] = ["2027-03-01", "2027-03-10"];
const PRICE: i64 = 15990;
const COST: i64 = 4990;

/// Sales, stock and losses in both stores on 2027-03-10: in Natal 3 units
/// received, 2 sold; in Janduís 4 received, 1 sold, 1 lost, 1 expired.
async fn busy(pool: PgPool) -> (Router, Shop) {
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let shop = sales_shop(&app, "acme", 3).await;
    let (owner, s) = (&shop.x.s.shop.owner, &shop.x.s);
    let natal: Vec<&str> = shop.natal_codes[..2].iter().map(String::as_str).collect();
    sell_on(&app, owner, (&s.natal, &natal), 2 * PRICE, MARCH[1]).await;
    let codes = receive(&app, owner, &s.jandu, &shop.variant, 3).await;
    sell_on(&app, owner, (&s.jandu, &[&codes[0]]), PRICE, MARCH[1]).await;
    let lost = write_off_body(&s.jandu, &[&codes[1]], "lost");
    expect(&write_off(&app, owner, lost).await, StatusCode::CREATED);
    let place = (s.jandu.as_str(), shop.variant.as_str());
    receive_at(&app, owner, place, (1, COST), Some("2027-03-01")).await;
    (app, shop)
}

/// A member of both stores with exactly `permissions`.
async fn holder(app: &Router, shop: &Shop, name: &str, permissions: &[&str]) -> String {
    let (owner, s) = (&shop.x.s.shop.owner, &shop.x.s);
    let role = json!({ "name": name, "permissions": permissions });
    let role = post(app, owner, "/roles", role).await;
    let role = id_of(&expect(&role, StatusCode::CREATED));
    let (id, cookie) = join(app, owner, &format!("{name}@acme.test"), &[&role]).await;
    for store in [&s.natal, &s.jandu] {
        let members = report(app, owner, &format!("/stores/{store}/members")).await;
        let mut ids: Vec<&str> = members
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["id"].as_str().unwrap())
            .collect();
        ids.push(&id);
        set_members(app, owner, store, &ids).await;
    }
    cookie
}

/// Every value under a cost or profit field, wherever it is.
fn costs(json: &Value) -> Vec<&Value> {
    match json {
        Value::Object(fields) => fields
            .iter()
            .flat_map(|(name, value)| {
                if name.contains("cost") || name.contains("profit") {
                    vec![value]
                } else {
                    costs(value)
                }
            })
            .collect(),
        Value::Array(items) => items.iter().flat_map(costs).collect(),
        _ => Vec::new(),
    }
}

/// Reports with no cost or profit in them, whoever asks.
const COSTLESS: [&str; 2] = ["/reports/fiado", "/reports/running-low"];

#[sqlx::test(migrations = "../../migrations")]
async fn each_permission_opens_its_part(pool: PgPool) {
    let (app, shop) = busy(pool).await;
    let s = &shop.x.s.shop;
    let reader = holder(&app, &shop, "reads", &["reports.view"]).await;
    let seer = holder(&app, &shop, "sees", &["costs.view", "sales.create"]).await;
    let both = holder(&app, &shop, "both", &["reports.view", "costs.view"]).await;
    for path in every_report(MARCH[0], MARCH[1]) {
        for refused in [&s.seller, &s.operator, &seer] {
            let problem = expect(&get(&app, &path, refused).await, StatusCode::FORBIDDEN);
            assert_eq!(problem["detail"], "missing permission reports.view");
        }
        for allowed in [&s.owner, &s.manager, &both] {
            let seen = report(&app, allowed, &path).await;
            assert!(costs(&seen).iter().all(|cost| cost.is_i64()), "{path}");
            let costless = COSTLESS.iter().any(|report| path.starts_with(report));
            assert_eq!(costs(&seen).is_empty(), costless, "{path}");
        }
        let seen = report(&app, &reader, &path).await;
        assert!(costs(&seen).iter().all(|cost| cost.is_null()), "{path}");
        let mut open = report(&app, &both, &path).await;
        hide(&mut open);
        assert_eq!(seen, open, "{path}: all but the costs is the same");
    }
}

/// `null` in every cost or profit field.
fn hide(json: &mut Value) {
    match json {
        Value::Object(fields) => {
            for (name, value) in fields.iter_mut() {
                if name.contains("cost") || name.contains("profit") {
                    *value = Value::Null;
                } else {
                    hide(value);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(hide),
        _ => {}
    }
}

/// The order by profit would tell the profits' order: refused, even when
/// there is nothing to order and whatever the cursor says.
#[sqlx::test(migrations = "../../migrations")]
async fn ordering_by_profit_takes_costs_view(pool: PgPool) {
    let (app, shop) = busy(pool).await;
    let reader = holder(&app, &shop, "reads", &["reports.view"]).await;
    for by in ["brand", "product"] {
        for period in [
            "from=2027-03-01&to=2027-03-10",
            "from=2020-01-01&to=2020-01-01",
        ] {
            let path = format!("/reports/sales-by-{by}?{period}&order_by=profit");
            let problem = expect(&get(&app, &path, &reader).await, StatusCode::FORBIDDEN);
            assert_eq!(problem["detail"], "missing permission costs.view");
            report(&app, &shop.x.s.shop.manager, &path).await;
        }
    }
}

/// (sold, units sold, stock in store, units lost) through four reports.
async fn figures(app: &Router, cookie: &str, store: Option<&str>) -> Value {
    let only = store.map_or_else(String::new, |store| format!("&store_id={store}"));
    let read = async |path: &str| report(app, cookie, &format!("{path}{only}")).await;
    let period = format!("from={}&to={}", MARCH[0], MARCH[1]);
    let month = read("/reports/month?").await;
    let products = read(&format!("/reports/sales-by-product?{period}")).await;
    let value = read("/reports/stock-value?").await;
    let losses = read(&format!("/reports/losses?{period}")).await;
    json!([
        month["current"]["sold_cents"],
        products["total"]["units"],
        value["total"]["sellable"]["units"],
        value["total"]["expired"]["units"],
        losses["lost"]["units"],
    ])
}

/// All stores means the reader's; another store is a 404, as elsewhere.
#[sqlx::test(migrations = "../../migrations")]
async fn a_report_covers_the_readers_stores(pool: PgPool) {
    let (app, shop) = busy(pool).await;
    let s = &shop.x.s;
    let (owner, manager) = (&s.shop.owner, &s.shop.manager);
    let natal = json!([2 * PRICE, 2, 1, 0, 0]);
    let jandu = json!([PRICE, 1, 1, 1, 1]);
    assert_eq!(
        figures(&app, owner, None).await,
        json!([3 * PRICE, 3, 2, 1, 1])
    );
    assert_eq!(figures(&app, owner, Some(&s.natal)).await, natal);
    assert_eq!(figures(&app, owner, Some(&s.jandu)).await, jandu);
    assert_eq!(figures(&app, manager, None).await, natal, "Natal only");
    assert_eq!(figures(&app, manager, Some(&s.natal)).await, natal);
    for path in every_report(MARCH[0], MARCH[1]) {
        let reply = get(&app, &format!("{path}&store_id={}", s.jandu), manager).await;
        let problem = expect(&reply, StatusCode::NOT_FOUND);
        assert_eq!(problem["detail"], format!("store {} not found", s.jandu));
    }
}

/// Another company, with the same people names and its own store: nothing of
/// the first one shows, nor does its store exist.
#[sqlx::test(migrations = "../../migrations")]
async fn another_company_sees_only_its_own(pool: PgPool) {
    let (app, shop) = busy(pool).await;
    let other = stores(&app, "other").await;
    let bare = owner_only(&app, "bare").await;
    for path in every_report(MARCH[0], MARCH[1]) {
        let theirs = report(&app, &other.shop.owner, &path).await;
        assert_eq!(theirs, report(&app, &bare, &path).await, "{path}");
        let first = format!("{path}&store_id={}", shop.x.s.natal);
        expect(
            &get(&app, &first, &other.shop.owner).await,
            StatusCode::NOT_FOUND,
        );
    }
    assert_ne!(
        my_id(&app, &bare).await,
        my_id(&app, &other.shop.owner).await
    );
}

/// A company with no store, product or sale gets zeros and empty lists.
#[sqlx::test(migrations = "../../migrations")]
async fn an_empty_company_gets_zeros(pool: PgPool) {
    let app = app_at(pool, utc(2027, Month::March, 10, (15, 0, 0)));
    let owner = owner_only(&app, "bare").await;
    let read = async |path: &str| report(&app, &owner, path).await;
    let month = read("/reports/month").await;
    assert_eq!(month["first_sale_on"], Value::Null);
    for figures in [&month["current"], &month["previous"]] {
        assert_eq!(figures["sold_cents"], 0);
        assert_eq!(figures["profit_cents"], 0);
        assert_eq!(figures["received"]["total_cents"], 0);
        assert_eq!(
            figures["received"]["by_method"].as_array().unwrap().len(),
            4
        );
    }
    assert_eq!(month["today"]["sale_count"], 0);
    let none = json!({ "units": 0, "net_cents": 0, "profit_cents": 0 });
    let period = "from=2027-03-01&to=2027-03-10";
    for by in ["brand", "product"] {
        let ranking = read(&format!("/reports/sales-by-{by}?{period}")).await;
        assert_eq!((&ranking["total"], &ranking["items"]), (&none, &json!([])));
    }
    for report in ["fiado", "running-low", "expiring"] {
        let page = read(&format!("/reports/{report}")).await;
        assert_eq!(
            (&page["items"], &page["next_cursor"]),
            (&json!([]), &Value::Null),
            "{report}"
        );
    }
    let value = read("/reports/stock-value").await;
    assert_eq!(value["total"]["sellable"]["units"], 0);
    assert_eq!(
        (&value["by_store"], &value["by_brand"]),
        (&json!([]), &json!([]))
    );
    let losses = read(&format!("/reports/losses?{period}")).await;
    assert_eq!(losses["lost"], json!({ "units": 0, "cost_cents": 0 }));
}
