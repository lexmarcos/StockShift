//! Variant names and default prices come from the catalog, through its
//! lib.rs, inside the same transaction (never its tables).

use std::collections::HashMap;

use catalog::{VariantFacts, VariantRef};
use platform::db::TenantTx;
use uuid::Uuid;

use super::error::{Inventory, InventoryError};

pub(crate) struct Variants(HashMap<Uuid, VariantFacts>);

impl Variants {
    /// The visible variants among `ids`; missing ones are absent.
    pub(crate) async fn load(tx: &mut TenantTx, ids: &[Uuid]) -> Inventory<Self> {
        let facts = catalog::variant_facts(tx, ids).await?;
        Ok(Self(
            facts.into_iter().map(|f| (f.reference.id, f)).collect(),
        ))
    }

    /// Like `load`, but every id must be visible (404 naming the first missing).
    pub(crate) async fn load_all(tx: &mut TenantTx, ids: &[Uuid]) -> Inventory<Self> {
        let variants = Self::load(tx, ids).await?;
        match ids.iter().find(|id| !variants.0.contains_key(id)) {
            Some(missing) => Err(InventoryError::not_found("variant", missing)),
            None => Ok(variants),
        }
    }

    pub(crate) fn facts(&self, id: Uuid) -> Inventory<&VariantFacts> {
        // Units and lots reference variants by foreign key: a loaded id that
        // isn't here means the catalog hid a variant stock points to.
        self.0
            .get(&id)
            .ok_or_else(|| InventoryError::not_found("variant", id))
    }

    pub(crate) fn reference(&self, id: Uuid) -> Inventory<VariantRef> {
        Ok(self.facts(id)?.reference.clone())
    }
}
