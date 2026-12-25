//! `sales_line_net_cents` (0035), which shares a sale's discount among its
//! lines, on generated sales: the lines add up to the sale's total exactly,
//! none is negative or above its price, and each is the exact fraction
//! rounded half up (checked against whole-number arithmetic in Rust).

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::TestRunner;
use sqlx::PgPool;

const SAMPLES: usize = 2_000;

/// `round(total * until / subtotal)`, half up.
fn rounded_share(total: i64, until: i64, subtotal: i64) -> i64 {
    let (total, until, subtotal) = (i128::from(total), i128::from(until), i128::from(subtotal));
    i64::try_from((2 * total * until + subtotal) / (2 * subtotal)).unwrap()
}

fn expected(prices: &[i64], total: i64) -> Vec<i64> {
    let subtotal: i64 = prices.iter().sum();
    let mut until = 0;
    prices
        .iter()
        .map(|price| {
            let before = until;
            until += price;
            if subtotal == 0 {
                return 0;
            }
            rounded_share(total, until, subtotal) - rounded_share(total, before, subtotal)
        })
        .collect()
}

/// The lines' net as the reports compute it: a running sum in a fixed order.
async fn net(pool: &PgPool, prices: &[i64], total: i64) -> Vec<i64> {
    let rows: Vec<(i64,)> = sqlx::query_as(
        "SELECT sales_line_net_cents($2, (sum(price) OVER ())::bigint,
                                     sum(price) OVER (ORDER BY n), price)
         FROM unnest($1::bigint[]) WITH ORDINALITY AS line(price, n) ORDER BY n",
    )
    .bind(prices)
    .bind(total)
    .fetch_all(pool)
    .await
    .unwrap();
    rows.into_iter().map(|(net,)| net).collect()
}

/// Prices from free to the most a price can be, and what of the subtotal is
/// charged, in millionths.
fn sales() -> impl Strategy<Value = (Vec<i64>, i64)> {
    let price = proptest::prop_oneof![0i64..=3, 1i64..=50_000, 0i64..=99_999_999];
    let charged = proptest::prop_oneof![
        proptest::strategy::Just(1_000_000i64),
        proptest::strategy::Just(0i64),
        0i64..=1_000_000
    ];
    (proptest::collection::vec(price, 1..=200), charged).prop_map(|(prices, charged)| {
        let subtotal: i128 = prices.iter().copied().map(i128::from).sum();
        let total = i64::try_from(subtotal * i128::from(charged) / 1_000_000).unwrap();
        (prices, total)
    })
}

#[sqlx::test(migrations = "../../../migrations")]
async fn the_lines_of_any_sale_add_up_to_its_total(pool: PgPool) {
    let mut runner = TestRunner::deterministic();
    let mut discounted = 0;
    for _ in 0..SAMPLES {
        let (prices, total) = sales().new_tree(&mut runner).unwrap().current();
        let lines = net(&pool, &prices, total).await;
        assert_eq!(lines.iter().sum::<i64>(), total, "{prices:?} for {total}");
        for (line, price) in lines.iter().zip(&prices) {
            assert!((0..=*price).contains(line), "{line} of {price}: {prices:?}");
        }
        assert_eq!(lines, expected(&prices, total), "{prices:?} for {total}");
        discounted += usize::from(total < prices.iter().sum());
    }
    assert!(discounted > 500, "only {discounted} sales with a discount");
}

/// By hand: 100 cents off 3 × 33,33; the cents land where rounding puts them.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_discount_is_shared_in_proportion_to_price(pool: PgPool) {
    assert_eq!(net(&pool, &[10_000, 5_000], 13_500).await, [9_000, 4_500]);
    // 9899/3 = 3299.67: until 3299.67 → 3300, 6599.33 → 6599, 9899.
    assert_eq!(
        net(&pool, &[3_333, 3_333, 3_333], 9_899).await,
        [3_300, 3_299, 3_300]
    );
    assert_eq!(net(&pool, &[1, 1, 1], 1).await, [0, 1, 0]);
    assert_eq!(net(&pool, &[0, 0], 0).await, [0, 0], "free units");
    assert_eq!(net(&pool, &[0, 700], 350).await, [0, 350], "one free");
}
