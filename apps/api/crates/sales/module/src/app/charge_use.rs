//! Paying a sale with charges made in InfinitePay's app. They are locked
//! here, in id order, after the sale's units and before its row (lock
//! order: migration 0025's header), then read: whatever another sale or a
//! refund did meanwhile is seen. The database refuses the same things
//! (trigger, unique key, foreign key); this names the reason.

use platform::db::TenantTx;
use sales_domain::{ChargeStatus, Payment, check_charge_fits};
use uuid::Uuid;

use super::charges::{CHARGE, status_of, terms_of};
use super::error::{Sales, SalesError};
use crate::infra::card_charges::{self as charges, ChargeRow};

pub(crate) async fn take_charges(
    tx: &mut TenantTx,
    store: Uuid,
    payments: &[Payment],
) -> Sales<()> {
    let ids: Vec<Uuid> = payments.iter().filter_map(|p| p.charge).collect();
    if ids.is_empty() {
        return Ok(());
    }
    charges::lock(tx.conn(), &ids).await?;
    let rows = charges::by_ids(tx.conn(), &ids).await?;
    for (index, payment) in payments.iter().enumerate() {
        let Some(id) = payment.charge else {
            continue;
        };
        let row = rows.iter().find(|row| row.id == id);
        let row = row.ok_or_else(|| SalesError::not_found(CHARGE, id))?;
        if let Some(why) = refusal(row, store)? {
            return Err(SalesError::ChargeUnavailable { charge: id, why });
        }
        check_charge_fits(index, payment, id, terms_of(row)?)?;
    }
    Ok(())
}

/// Why the charge can't pay a sale of `store`, if it can't.
fn refusal(row: &ChargeRow, store: Uuid) -> Sales<Option<String>> {
    if row.store_id != store {
        return Ok(Some("it was made in another store".to_owned()));
    }
    if let Some(sale) = row.sale_id {
        return Ok(Some(format!("it already paid sale {sale}")));
    }
    Ok(match status_of(row)? {
        ChargeStatus::Approved => None,
        ChargeStatus::Open => Some("it wasn't approved yet".to_owned()),
        ChargeStatus::Declined => Some("it was declined".to_owned()),
        ChargeStatus::Refunded => Some("it was refunded".to_owned()),
    })
}
