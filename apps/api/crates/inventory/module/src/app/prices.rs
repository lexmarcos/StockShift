//! Store prices: effective price = the store's override ?? the catalog's
//! sale price. Every override change is in `store_price_changes` (trigger).

use kernel::Money;
use platform::auth::AuthContext;
use uuid::Uuid;

use super::error::{Inventory, InventoryError};
use super::refs::Variants;
use super::stores::{StoresProof, require_store};
use super::views::StorePrice;
use super::{InventoryDeps, begin};
use crate::infra::prices;

/// At most this many ids per `variant_ids` query.
pub(crate) const MAX_PRICE_VARIANTS: usize = 200;

/// `variant_ids=a,b,c` → ids (1..=200, each a UUID).
pub(crate) fn parse_variant_ids(raw: &str) -> Inventory<Vec<Uuid>> {
    let ids: Vec<Uuid> = raw
        .split(',')
        .map(|part| {
            Uuid::parse_str(part.trim()).map_err(|_| {
                InventoryError::Invalid(format!(
                    "variant_ids: {part:?} is not a UUID; expected comma-separated UUIDs"
                ))
            })
        })
        .collect::<Inventory<_>>()?;
    if ids.len() > MAX_PRICE_VARIANTS {
        let message = format!(
            "variant_ids: at most {MAX_PRICE_VARIANTS} ids, got {}",
            ids.len()
        );
        return Err(InventoryError::Invalid(message));
    }
    Ok(ids)
}

/// Effective prices in `store`, in the order asked.
pub(crate) async fn effective_prices(
    deps: &InventoryDeps,
    auth: &AuthContext,
    store: Uuid,
    variant_ids: &[Uuid],
) -> Inventory<Vec<StorePrice>> {
    let mut tx = begin(deps, auth).await?;
    require_store(tx.conn(), store).await?;
    let variants = Variants::load_all(&mut tx, variant_ids).await?;
    let overrides = prices::overrides(tx.conn(), store, variant_ids).await?;
    tx.commit().await?;
    variant_ids
        .iter()
        .map(|id| {
            let overridden = overrides.get(id).copied();
            let default = variants.facts(*id)?.sale_price_cents;
            Ok(StorePrice {
                variant_id: *id,
                sale_price_cents: overridden.unwrap_or(default),
                overridden: overridden.is_some(),
            })
        })
        .collect()
}

pub(crate) async fn set_price(
    deps: &InventoryDeps,
    proof: &StoresProof,
    store: Uuid,
    variant: Uuid,
    cents: i64,
) -> Inventory<StorePrice> {
    let price = Money::from_cents(cents)
        .map_err(|error| InventoryError::Invalid(format!("sale_price_cents: {error}")))?;
    let mut tx = begin(deps, proof.context()).await?;
    require_store(tx.conn(), store).await?;
    Variants::load_all(&mut tx, &[variant]).await?;
    prices::set(tx.conn(), store, variant, price.cents()).await?;
    tx.commit().await?;
    Ok(StorePrice {
        variant_id: variant,
        sale_price_cents: price.cents(),
        overridden: true,
    })
}

/// Back to the catalog price; idempotent.
pub(crate) async fn remove_price(
    deps: &InventoryDeps,
    proof: &StoresProof,
    store: Uuid,
    variant: Uuid,
) -> Inventory<()> {
    let mut tx = begin(deps, proof.context()).await?;
    require_store(tx.conn(), store).await?;
    Variants::load_all(&mut tx, &[variant]).await?;
    prices::remove(tx.conn(), store, variant).await?;
    Ok(tx.commit().await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn variant_ids_are_comma_separated_uuids() {
        let id = Uuid::now_v7();
        assert_eq!(
            parse_variant_ids(&format!("{id}, {id}")).unwrap(),
            vec![id, id]
        );
        assert!(parse_variant_ids("nope").is_err());
        assert!(parse_variant_ids("").is_err());
        let many = vec![id.to_string(); 201].join(",");
        assert!(parse_variant_ids(&many).is_err());
    }
}
