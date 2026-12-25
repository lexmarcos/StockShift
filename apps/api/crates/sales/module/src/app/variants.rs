//! Variant names come from the catalog, through its lib.rs, inside the same
//! transaction (never its tables).

use std::collections::HashMap;

use catalog::{VariantFacts, VariantRef};
use platform::db::TenantTx;
use uuid::Uuid;

use super::error::{Sales, SalesError};

pub(crate) struct Variants(HashMap<Uuid, VariantFacts>);

impl Variants {
    pub(crate) async fn load(tx: &mut TenantTx, ids: &[Uuid]) -> Sales<Self> {
        let facts = catalog::variant_facts(tx, ids).await?;
        Ok(Self(
            facts.into_iter().map(|f| (f.reference.id, f)).collect(),
        ))
    }

    /// Lines reference variants by foreign key: a loaded id that isn't here
    /// means the catalog hid a variant a sale points to.
    pub(crate) fn facts(&self, id: Uuid) -> Sales<&VariantFacts> {
        self.0
            .get(&id)
            .ok_or_else(|| SalesError::not_found("variant", id))
    }

    pub(crate) fn reference(&self, id: Uuid) -> Sales<VariantRef> {
        Ok(self.facts(id)?.reference.clone())
    }
}
