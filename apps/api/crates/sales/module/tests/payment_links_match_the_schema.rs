//! sales-domain's payment link rules, and the address rule, agree with
//! migration 0026: every status change, the minimum, the lifetime and the
//! reservation's margin, what the customer reads, which addresses are
//! InfinitePay's.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "integration test: a failed setup must fail the test"
)]

use kernel::Money;
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sales::CheckoutUrl;
use sales_domain::{
    HOLD_MARGIN, LINK_LIFETIME, PaymentLinkStatus, check_link_total, link_description,
    parse_link_method,
};
use sqlx::PgPool;
use uuid::Uuid;

#[path = "../../../inventory/module/tests/support/mod.rs"]
mod support;

#[path = "support/links.rs"]
mod links;

use links::*;
use support::*;

fn samples<T: std::fmt::Debug>(count: usize, strategy: impl Strategy<Value = T>) -> Vec<T> {
    let mut runner = TestRunner::deterministic();
    (0..count)
        .map(|_| strategy.new_tree(&mut runner).unwrap().current())
        .collect()
}

async fn accepts(pool: &PgPool, sql: &'static str, value: &str) -> bool {
    let (ok,): (bool,) = sqlx::query_as(sql)
        .bind(value)
        .fetch_one(pool)
        .await
        .unwrap();
    ok
}

/// How the app takes a new link to `status`, at `T0` + an hour.
fn path_to(link: Uuid, status: PaymentLinkStatus) -> Vec<String> {
    let given_up = || vec![give_up_sql(link), settle_sql(link, &after("2 hours"))];
    match status {
        PaymentLinkStatus::Waiting => Vec::new(),
        PaymentLinkStatus::Sold => vec![settle_sql(link, &after("1 hour"))],
        PaymentLinkStatus::Cancelled => vec![give_up_sql(link)],
        PaymentLinkStatus::Paid => given_up(),
        PaymentLinkStatus::Refunded => {
            let mut steps = given_up();
            steps.push(refund_sql(link));
            steps
        }
    }
}

/// The columns each status needs (the CHECKs'), so only the change itself
/// can be refused.
fn change_sql(link: Uuid, sale: Uuid, to: PaymentLinkStatus, paid_before: bool) -> String {
    let payment = match paid_before {
        true => "",
        false => ", method = 'pix', confirmed_by = 'seller'",
    };
    let columns = match to {
        PaymentLinkStatus::Waiting | PaymentLinkStatus::Cancelled => String::new(),
        PaymentLinkStatus::Sold => {
            format!(", sale_id = '{sale}', unsold_reason = NULL, unsold_detail = NULL{payment}")
        }
        PaymentLinkStatus::Paid => {
            format!(", unsold_reason = 'refused', unsold_detail = 'x'{payment}")
        }
        PaymentLinkStatus::Refunded => format!(", refunded_at = {T0}"),
    };
    format!(
        "UPDATE payment_links SET status = '{}', decided_at = {}{columns} WHERE id = '{link}'",
        to.as_str(),
        after("3 hours")
    )
}

#[sqlx::test(migrations = "../../../migrations")]
async fn every_status_change_gets_the_same_answer(pool: PgPool) {
    let shop = link_shop(&pool, 20).await;
    let mut unit = 0;
    let mut allowed = 0;
    for from in PaymentLinkStatus::ALL {
        for to in PaymentLinkStatus::ALL.into_iter().filter(|to| *to != from) {
            unit += 1;
            let id = link(&pool, &shop, &[unit]).await;
            for step in path_to(id, from) {
                done(&pool, &shop, &step).await;
            }
            let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
            let sale = sale_in(&mut tx, shop.natal).await.unwrap();
            let paid_before = matches!(
                from,
                PaymentLinkStatus::Sold | PaymentLinkStatus::Paid | PaymentLinkStatus::Refunded
            );
            let sql = run(&mut tx, &change_sql(id, sale, to, paid_before)).await;
            let rust = from.change(to);
            assert_eq!(rust.is_ok(), sql.is_ok(), "{from:?} -> {to:?}: {sql:?}");
            allowed += usize::from(sql.is_ok());
            if let (Err(why), Err(refused)) = (rust, sql) {
                assert_eq!(code_of(&refused), "SSLNK", "{refused}");
                let says = format!("payment link {id} can't be {}: {why}", to.as_str());
                assert!(refused.to_string().contains(&says), "{refused} / {says}");
            }
        }
        assert_eq!(PaymentLinkStatus::parse(from.as_str()), Some(from));
    }
    assert_eq!(allowed, 7);
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_margin_the_lifetime_and_the_minimum_are_the_same(pool: PgPool) {
    let (margin,): (i64,) =
        sqlx::query_as("SELECT extract(epoch FROM sales_link_hold_margin())::bigint")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(margin, HOLD_MARGIN.whole_seconds());

    let shop = link_shop(&pool, 1).await;
    for (seconds, ok) in [(-1, false), (0, true), (1, false)] {
        let lifetime = LINK_LIFETIME.whole_seconds() + seconds;
        let sql = link_sql(Uuid::now_v7(), shop.natal, 1, T0)
            .replace("'24 hours'", &format!("'{lifetime} seconds'"));
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        assert_eq!(run(&mut tx, &sql).await.is_ok(), ok, "{lifetime}");
    }
    for cents in [0, 1, 99, 100, 101] {
        let sql = link_sql(Uuid::now_v7(), shop.natal, 1, T0).replace(
            "1000,\n                 0, 1000",
            &format!("{cents}, 0, {cents}"),
        );
        assert!(sql.contains(&format!(" {cents}, 0, {cents}")), "{sql}");
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let rust = check_link_total(Money::from_cents(cents).unwrap());
        assert_eq!(run(&mut tx, &sql).await.is_ok(), rust.is_ok(), "{cents}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn only_pix_and_credit_cards_pay_a_link(pool: PgPool) {
    let shop = link_shop(&pool, 5).await;
    let methods = ["cash", "pix", "debit_card", "credit_card", "fiado"];
    for (n, method) in (1..).zip(methods) {
        let id = link(&pool, &shop, &[n]).await;
        let sql = settle_sql(id, &after("1 hour")).replace("'pix'", &format!("'{method}'"));
        let mut tx = as_actor(&pool, &shop.acme, shop.seller).await;
        let settled = run(&mut tx, &sql).await;
        assert_eq!(
            parse_link_method(method).is_ok(),
            settled.is_ok(),
            "{method}"
        );
    }
}

/// What Rust builds, PostgreSQL stores: any product and variation name.
#[sqlx::test(migrations = "../../../migrations")]
async fn every_description_fits(pool: PgPool) {
    const FITS: &str = "SELECT catalog_text_ok($1, 120, false)";
    let name = "[A-Za-zçã0-9][ -~çãéü]{0,118}[A-Za-z0-9]";
    let label = proptest::option::of("[0-9a-z]{1,30}( [a-z]{1,28})?");
    for (product, label, units) in samples(500, (name, label, 1usize..=200)) {
        let text = link_description(&product, label.as_deref(), units);
        assert!(accepts(&pool, FITS, &text).await, "{text:?}");
        let tail = format!(" e mais {}", units - 1);
        assert_eq!(text.ends_with(&tail), units > 1, "{text:?}");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn only_infinitepays_addresses_are_kept(pool: PgPool) {
    const VALID: &str = "SELECT sales_checkout_url_is_valid($1)";
    let long = |n: usize| format!("https://infinitepay.io/{}", "x".repeat(n));
    let edge = 2_048 - "https://infinitepay.io/".len();
    for (raw, ours) in [
        (
            "https://checkout.infinitepay.com.br/loja?lenc=G-4A.x%3D",
            true,
        ),
        ("https://checkout.infinitepay.io/loja", true),
        ("https://infinitepay.io", true),
        ("https://a.b.infinitepay.com.br/x#y", true),
        (&long(edge), true),
        (&long(edge + 1), false),
        ("http://checkout.infinitepay.com.br/loja", false),
        ("https://evilinfinitepay.io/loja", false),
        ("https://infinitepay.com.br.evil.test/loja", false),
        ("https://evil.test/infinitepay.io", false),
        ("https://infinitepay.io@evil.test/", false),
        ("https://user@infinitepay.io/", false),
        ("https://infinitepay.io:8443/", false),
        ("https://infinitepay.io./x", false),
        ("https://-_.infinitepay.io/x", false),
        ("javascript:alert(1)//infinitepay.io/", false),
        ("infinitepay.io/loja", false),
        ("", false),
    ] {
        let kept = CheckoutUrl::parse(raw);
        assert_eq!(kept.is_some(), ours, "{raw}");
        match kept {
            Some(url) => assert!(accepts(&pool, VALID, url.as_str()).await, "{raw}"),
            None => assert!(!accepts(&pool, VALID, raw).await, "{raw}"),
        }
    }
    let near = "https?://([a-zA-Z0-9.@:/_-]{0,12}[./@])?infinitepay\\.(io|com\\.br|com)[.:/?@#]?[ -~é]{0,12}";
    let mut kept = 0;
    for raw in samples(2_000, near) {
        if let Some(url) = CheckoutUrl::parse(&raw) {
            kept += 1;
            assert!(accepts(&pool, VALID, url.as_str()).await, "{raw:?}");
        }
    }
    assert!(kept > 100, "only {kept} kept");
}
