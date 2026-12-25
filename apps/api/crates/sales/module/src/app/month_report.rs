//! The month: sold, received and profit, against the month before. Every
//! figure is by the day it happened (`sold_on`, `received_on`), not by when
//! it was typed in; a refund is of the day of the cancellation.

use kernel::DatePeriod;
use platform::auth::cost::CostSight;
use platform::db::TenantTx;
use sales_domain::{PaymentMethod, ReportMonth, profit_cents};
use uuid::Uuid;

use super::error::Sales;
use super::report_views::{DaySales, MethodReceived, MonthReport, PeriodFigures, Received};
use super::sale_read::money;
use super::{ReportProof, SalesDeps, begin_report};
use crate::infra::report_reads::{self as reads, ReceivedRow};

/// Money comes in by these; fiado is a promise.
const RECEIVED_BY: [PaymentMethod; 4] = [
    PaymentMethod::Cash,
    PaymentMethod::Pix,
    PaymentMethod::DebitCard,
    PaymentMethod::CreditCard,
];

pub(crate) async fn month_report(
    deps: &SalesDeps,
    proof: &ReportProof,
    raw_month: Option<&str>,
    store: Option<Uuid>,
) -> Sales<MonthReport> {
    let (mut tx, today) = begin_report(deps, proof, store).await?;
    let month = ReportMonth::parse(raw_month, today)?;
    let current = figures(&mut tx, month.period(), store).await?;
    let previous = figures(&mut tx, month.compared_with(), store).await?;
    let first_sale_on = reads::first_sale_on(tx.conn(), store).await?;
    let sold_today = reads::sold(tx.conn(), DatePeriod::ending_on(today, 1), store).await?;
    tx.commit().await?;
    Ok(MonthReport {
        month: month.name(),
        finished: month.finished(),
        current,
        previous,
        first_sale_on,
        today: DaySales {
            on: today,
            sold_cents: sold_today.sold_cents,
            sale_count: sold_today.sale_count,
        },
    })
}

async fn figures(
    tx: &mut TenantTx,
    period: DatePeriod,
    store: Option<Uuid>,
) -> Sales<PeriodFigures> {
    let sold = reads::sold(tx.conn(), period, store).await?;
    let received = reads::received(tx.conn(), period, store).await?;
    let charged = money(sold.sold_cents)?;
    let profit = sold.cost_cents.derive(|cost| profit_cents(charged, cost));
    Ok(PeriodFigures {
        period: period.into(),
        sold_cents: sold.sold_cents,
        sale_count: sold.sale_count,
        cancelled_count: sold.cancelled_count,
        profit_cents: CostSight::of(tx.auth()).show(profit),
        received: received_view(&received),
    })
}

fn received_view(rows: &[ReceivedRow]) -> Received {
    let by_method: Vec<MethodReceived> = RECEIVED_BY
        .into_iter()
        .map(|method| method_received(method, rows))
        .collect();
    let sum = |part: fn(&MethodReceived) -> i64| by_method.iter().map(part).sum();
    let by_card_cents = RECEIVED_BY
        .into_iter()
        .zip(&by_method)
        .filter(|(method, _)| method.is_card())
        .map(|(_, part)| part.from_sales_cents + part.from_fiado_cents)
        .sum();
    Received {
        total_cents: sum(|part| part.total_cents),
        from_sales_cents: sum(|part| part.from_sales_cents),
        from_fiado_cents: sum(|part| part.from_fiado_cents),
        refunded_cents: sum(|part| part.refunded_cents),
        by_card_cents,
        by_method,
    }
}

/// One method's part; a method with no row received nothing.
fn method_received(method: PaymentMethod, rows: &[ReceivedRow]) -> MethodReceived {
    let row = rows.iter().find(|row| row.method == method.as_str());
    let (from_sales_cents, from_fiado_cents, refunded_cents) = row.map_or((0, 0, 0), |row| {
        (
            row.from_sales_cents,
            row.from_fiado_cents,
            row.refunded_cents,
        )
    });
    MethodReceived {
        method: method.into(),
        total_cents: from_sales_cents + from_fiado_cents - refunded_cents,
        from_sales_cents,
        from_fiado_cents,
        refunded_cents,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(method: &str, sales: i64, fiado: i64, refunded: i64) -> ReceivedRow {
        ReceivedRow {
            method: method.to_owned(),
            from_sales_cents: sales,
            from_fiado_cents: fiado,
            refunded_cents: refunded,
        }
    }

    #[test]
    fn the_four_methods_add_up_and_cards_are_before_refunds() {
        let view = received_view(&[row("credit_card", 900, 100, 700), row("pix", 50, 0, 80)]);
        let totals: Vec<i64> = view.by_method.iter().map(|part| part.total_cents).collect();
        assert_eq!(totals, [0, -30, 0, 300], "cash, pix, debit, credit");
        assert_eq!(
            (
                view.from_sales_cents,
                view.from_fiado_cents,
                view.refunded_cents
            ),
            (950, 100, 780)
        );
        assert_eq!((view.total_cents, view.by_card_cents), (270, 1000));
    }
}
