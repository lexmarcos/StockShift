//! After a scan on the selling screen: what the unit is, its price in the
//! store, and whether it can be sold there now, or on the earlier day the
//! sale was made (and why not). Nothing is locked or written: the sale
//! itself decides.

use inventory_domain::UnitCode;
use platform::auth::cost::CostSight;
use sales_domain::BusinessDate;
use uuid::Uuid;

use super::error::Sales;
use super::selling::sale_time;
use super::views::UnitForSale;
use super::{CreateProof, SalesDeps, begin};

/// `raw` with or without `SS1:`; malformed → 422, unknown or invisible unit
/// or store → 404. `sold_on` like a sale's.
pub(crate) async fn unit_for_sale(
    deps: &SalesDeps,
    proof: &CreateProof,
    store: Uuid,
    raw: &str,
    sold_on: Option<&str>,
) -> Sales<UnitForSale> {
    let code = UnitCode::parse(raw)?;
    let sold_on = BusinessDate::parse("sold_on", sold_on)?;
    let mut tx = begin(deps, proof.context()).await?;
    let time = sale_time(&mut tx, sold_on, deps.clock.now()).await?;
    let unit = inventory::unit_for_sale(&mut tx, store, &code, time).await?;
    let product = unit.variant.product.id;
    let covers = catalog::cover_photos(&mut tx, &[product]).await?;
    tx.commit().await?;
    Ok(UnitForSale {
        photo_url: covers.get(&product).map(|photo| photo.url.clone()),
        price_cents: unit.price.cents(),
        cost_cents: CostSight::of(proof.context()).show(unit.cost),
        sellable: unit.refusal.is_none(),
        refusal: unit.refusal,
        code: unit.code,
        variant: unit.variant,
        lot: unit.lot,
    })
}
