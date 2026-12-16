//! Payment links through the real API, with InfinitePay replaced by a named
//! fake: one company's account, on a clock each test moves by building the
//! router again over the same database.

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::http::{Method, StatusCode};
use kernel::{FixedClock, TenantId};
use sales::{
    CheckoutUrl, GatewayError, GatewayFuture, LinkOrder, PaymentLinkAccount, PaymentLinkGateway,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::{Duration, Month, OffsetDateTime};
use uuid::Uuid;

use super::catalog::{expect, post};
use super::client::Reply;
use super::inventory::{app_with, utc};
use super::sales::{Shop, sales_shop};
use super::team::{call, get};

/// What each unit of `sales_shop` sells for.
pub const PRICE: i64 = 15990;

/// Named fake of the gateway: hands out a fresh page per call, or the
/// scripted error, and keeps every order it was given.
#[derive(Debug, Default)]
pub struct FakeLinkGateway {
    failing: Mutex<Option<GatewayError>>,
    orders: Mutex<Vec<LinkOrder>>,
}

impl FakeLinkGateway {
    /// Every call answers `error` from now on; `None` = works again.
    pub fn fail_with(&self, error: Option<GatewayError>) {
        *self.failing.lock().unwrap() = error;
    }

    pub fn orders(&self) -> Vec<LinkOrder> {
        self.orders.lock().unwrap().clone()
    }
}

/// The page the fake gives on its `n`th call (from 1).
pub fn page(n: usize) -> String {
    format!("https://checkout.infinitepay.com.br/loja-da-ana?lenc={n}")
}

impl PaymentLinkGateway for FakeLinkGateway {
    fn create_link<'a>(&'a self, order: &'a LinkOrder) -> GatewayFuture<'a> {
        let mut orders = self.orders.lock().unwrap();
        orders.push(order.clone());
        let answer = match self.failing.lock().unwrap().clone() {
            Some(error) => Err(error),
            None => Ok(CheckoutUrl::parse(&page(orders.len())).unwrap()),
        };
        Box::pin(async move { answer })
    }
}

/// A shop whose company has the InfinitePay account.
pub struct LinkShop {
    pub pool: PgPool,
    pub shop: Shop,
    pub gateway: Arc<FakeLinkGateway>,
    pub company: TenantId,
}

/// 2026-03-10, noon in Fortaleza: long before any wall clock of these tests.
pub fn t0() -> OffsetDateTime {
    utc(2026, Month::March, 10, (15, 0, 0))
}

pub async fn link_shop(pool: PgPool, units: i64) -> LinkShop {
    let app = super::app(pool.clone());
    let shop = sales_shop(&app, "acme", units).await;
    let me = expect(
        &get(&app, "/auth/me", &shop.x.s.shop.owner).await,
        StatusCode::OK,
    );
    let company =
        Uuid::parse_str(me.pointer("/tenant_id").and_then(Value::as_str).unwrap()).unwrap();
    LinkShop {
        pool,
        shop,
        gateway: Arc::default(),
        company: TenantId::from_uuid(company),
    }
}

impl LinkShop {
    /// The router `after` `t0`, with links on.
    pub fn app(&self, after: Duration) -> Router {
        self.app_for(self.company, after)
    }

    /// The same, with the account belonging to `company`.
    pub fn app_for(&self, company: TenantId, after: Duration) -> Router {
        app_with(self.pool.clone(), |state| {
            state.inventory.clock = Arc::new(FixedClock(t0() + after));
            state.payment_links = Some(PaymentLinkAccount {
                company,
                gateway: self.gateway.clone(),
            });
        })
    }

    pub fn seller(&self) -> &str {
        &self.shop.x.s.shop.seller
    }

    pub fn natal(&self) -> &str {
        &self.shop.x.s.natal
    }

    pub fn body(&self, units: &[usize]) -> Value {
        let codes: Vec<&str> = units.iter().map(|n| self.code(*n)).collect();
        link_body(self.natal(), &codes)
    }

    pub fn code(&self, n: usize) -> &str {
        self.shop.natal_codes.get(n).unwrap()
    }

    /// The seller's link of these units, made at `t0`.
    pub async fn link(&self, units: &[usize]) -> Value {
        self.link_after(units, Duration::ZERO).await
    }

    pub async fn link_after(&self, units: &[usize], after: Duration) -> Value {
        let reply = post_link(&self.app(after), self.seller(), self.body(units)).await;
        expect(&reply, StatusCode::CREATED)
    }
}

pub fn link_body(store: &str, codes: &[&str]) -> Value {
    json!({ "store_id": store, "idempotency_key": Uuid::now_v7(), "unit_codes": codes })
}

pub async fn post_link(app: &Router, cookie: &str, body: Value) -> Reply {
    post(app, cookie, "/payment-links", body).await
}

pub async fn confirm(app: &Router, cookie: &str, id: &str, method: &str) -> Reply {
    let path = format!("/payment-links/{id}/confirm");
    post(app, cookie, &path, json!({ "method": method })).await
}

/// `what`: url, give-up, sell or refund.
pub async fn act_on(app: &Router, cookie: &str, id: &str, what: &str) -> Reply {
    let path = format!("/payment-links/{id}/{what}");
    call(app, Method::POST, &path, cookie, None).await
}

pub async fn show_link(app: &Router, cookie: &str, id: &str) -> Reply {
    get(app, &format!("/payment-links/{id}"), cookie).await
}

pub async fn list_links(app: &Router, cookie: &str, store: &str, more: &str) -> Reply {
    get(
        app,
        &format!("/payment-links?store_id={store}{more}"),
        cookie,
    )
    .await
}

/// The problem's detail, with its status checked.
pub fn refused(reply: &Reply, status: StatusCode) -> String {
    assert_eq!(reply.status, status, "{}", reply.body);
    let problem = reply.json();
    let detail = problem.pointer("/detail").and_then(Value::as_str);
    detail.unwrap().to_owned()
}
