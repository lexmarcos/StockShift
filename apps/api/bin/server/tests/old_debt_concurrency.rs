//! Races on one customer's old debt (migration 0036's lock order), like
//! `fiado_concurrency.rs`: a transaction holds the customer's lock, both
//! requests are seen waiting in pg_stat_activity, then it is released and
//! either may win. The loser is refused cleanly.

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

use support::catalog::{expect, id_of};
use support::client::Reply;
use support::fiado::{account, pay_customer, payment_body};
use support::inventory::{app_at, utc};
use support::old_debts::{card, post_old_debt, recorded, void_old_debt};
use support::sales::{Shop, as_api, customer_id, exec, sales_shop, until_waiting};

struct Race {
    pool: PgPool,
    app: Router,
    shop: Shop,
    maria: String,
}

impl Race {
    async fn new(pool: PgPool) -> Self {
        let app = app_at(pool.clone(), utc(2026, Month::December, 10, (15, 0, 0)));
        let shop = sales_shop(&app, "acme", 1).await;
        let maria = customer_id(&app, &shop.x.s.shop.seller, "Maria").await;
        Self {
            pool,
            app,
            shop,
            maria,
        }
    }

    fn manager(&self) -> &str {
        &self.shop.x.s.shop.manager
    }

    /// Both requests queue on locks while Maria's is held, then run.
    async fn between(
        &self,
        a: impl Future<Output = Reply> + Send + 'static,
        b: impl Future<Output = Reply> + Send + 'static,
    ) -> [Reply; 2] {
        let mut held = as_api(&self.pool, &self.app, self.manager()).await;
        let lock = format!("SELECT sales_lock_customer('{}')", self.maria);
        exec(&mut held, lock).await;
        let (a, b) = (tokio::spawn(a), tokio::spawn(b));
        until_waiting(&self.pool, 2).await;
        held.rollback().await.unwrap();
        [a.await.unwrap(), b.await.unwrap()]
    }

    /// A request recording `body`, ready to be raced.
    fn record(&self, body: Value) -> impl Future<Output = Reply> + Send + 'static {
        let (app, maria) = (self.app.clone(), self.maria.clone());
        let cookie = self.manager().to_owned();
        async move { post_old_debt(&app, &cookie, &maria, body).await }
    }

    async fn account(&self) -> Value {
        let reply = account(&self.app, self.manager(), &self.maria).await;
        expect(&reply, StatusCode::OK)
    }
}

/// Either the payment is received first (then the debt can't be voided) or
/// the debt is voided first (then nothing is owed). Never both.
#[sqlx::test(migrations = "../../migrations")]
async fn a_payment_and_a_void_queue_and_one_wins(pool: PgPool) {
    let race = Race::new(pool).await;
    let natal = race.shop.x.s.natal.clone();
    let debt = recorded(&race.app, race.manager(), &race.maria, card(&natal)).await;
    let debt = id_of(&debt);
    let (app, maria) = (race.app.clone(), race.maria.clone());
    let seller = race.shop.x.s.shop.seller.clone();
    let body = payment_body(&natal, "pix", 2000);
    let payment = async move { pay_customer(&app, &seller, &maria, body).await };
    let (app, maria) = (race.app.clone(), race.maria.clone());
    let manager = race.manager().to_owned();
    let void = async move { void_old_debt(&app, &manager, (&maria, &debt), None).await };
    let [payment, void] = race.between(payment, void).await;
    let mine = race.account().await;
    if payment.status == StatusCode::CREATED {
        let refused = expect(&void, StatusCode::CONFLICT);
        let says = "payments already settled 2000 cents of it";
        assert!(void.body.contains(says), "{refused}");
        assert_eq!(mine["balance_cents"], 3000);
    } else {
        expect(&void, StatusCode::OK);
        assert_eq!(
            expect(&payment, StatusCode::UNPROCESSABLE_ENTITY)["detail"],
            "a payment of 2000 cents is more than the 0 cents the customer owes"
        );
        assert_eq!(mine["balance_cents"], 0);
        assert_eq!(mine["payments"], json!([]));
    }
}

/// A retry while the first is still in flight replays it.
#[sqlx::test(migrations = "../../migrations")]
async fn the_same_card_twice_at_once_is_recorded_once(pool: PgPool) {
    let race = Race::new(pool).await;
    let body = card(&race.shop.x.s.natal);
    let (first, second) = (race.record(body.clone()), race.record(body));
    let replies = race.between(first, second).await;
    let mut statuses = replies.each_ref().map(|reply| reply.status);
    statuses.sort();
    assert_eq!(
        statuses,
        [StatusCode::OK, StatusCode::CREATED],
        "{} / {}",
        replies[0].body,
        replies[1].body
    );
    assert_eq!(replies[0].json(), replies[1].json());
    let debts = &race.account().await["old_debts"];
    assert_eq!(debts.as_array().unwrap().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn two_cards_of_one_customer_at_once_leave_one(pool: PgPool) {
    let race = Race::new(pool).await;
    let natal = &race.shop.x.s.natal;
    let (first, second) = (race.record(card(natal)), race.record(card(natal)));
    let replies = race.between(first, second).await;
    let mut statuses = replies.each_ref().map(|reply| reply.status);
    statuses.sort();
    assert_eq!(statuses, [StatusCode::CREATED, StatusCode::CONFLICT]);
    assert_eq!(race.account().await["balance_cents"], 5000);
}
