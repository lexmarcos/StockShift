//! Variants: label, weight, sale price and barcodes. Archived, never
//! deleted. The "≥ 1 active variant" and label rules are database triggers
//! (deferred to commit); their SQLSTATEs map to 409/422 in `error`.

use catalog_domain::{
    CatalogRuleError, Gtin, VariantLabel, WeightGrams, check_distinct_barcodes, sale_price,
};
use platform::auth::AuthContext;
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::error::{Catalog, CatalogError};
use super::views::{PriceChangeView, VariantView};
use super::{CatalogDeps, ManageProof, write_tx};
use crate::infra::variants::{self, VariantChanges, VariantFields};
use crate::infra::{barcodes, products};

/// A variant as requested.
pub(crate) struct VariantInput {
    pub label: Option<String>,
    pub weight_grams: Option<i64>,
    pub sale_price_cents: i64,
    pub barcodes: Vec<String>,
}

/// A variant whose fields passed the domain rules.
pub(crate) struct ValidVariant {
    pub label: Option<VariantLabel>,
    pub weight: Option<WeightGrams>,
    pub sale_price_cents: i64,
    pub barcodes: Vec<Gtin>,
}

impl ValidVariant {
    pub(crate) fn parse(input: &VariantInput) -> Result<Self, CatalogRuleError> {
        let barcodes = parse_barcodes(&input.barcodes)?;
        Ok(Self {
            label: VariantLabel::parse_optional(input.label.as_deref())?,
            weight: input.weight_grams.map(WeightGrams::parse).transpose()?,
            sale_price_cents: sale_price(input.sale_price_cents)?.cents(),
            barcodes,
        })
    }

    /// Inserts the variant (its price lands in the history via the trigger)
    /// and its barcodes.
    pub(crate) async fn insert(
        &self,
        conn: &mut PgConnection,
        proof: &ManageProof,
        product_id: Uuid,
    ) -> Catalog<Uuid> {
        let id = Uuid::now_v7();
        let tenant_id = proof.context().tenant_id();
        let fields = VariantFields {
            label: self.label.as_ref().map(VariantLabel::as_str),
            weight_grams: self.weight.map(WeightGrams::grams),
            sale_price_cents: self.sale_price_cents,
        };
        variants::insert(conn, tenant_id, (id, product_id), &fields).await?;
        barcodes::replace(conn, tenant_id, id, &code_strs(&self.barcodes)).await?;
        Ok(id)
    }
}

/// Valid GTINs, none listed twice.
fn parse_barcodes(raw: &[String]) -> Result<Vec<Gtin>, CatalogRuleError> {
    let codes = raw
        .iter()
        .map(|code| Gtin::parse(code))
        .collect::<Result<Vec<_>, _>>()?;
    check_distinct_barcodes(&codes.iter().collect::<Vec<_>>())?;
    Ok(codes)
}

fn code_strs(codes: &[Gtin]) -> Vec<&str> {
    codes.iter().map(Gtin::as_str).collect()
}

/// Adds a variant to a product. Adding a second variant to a product whose
/// only variant has no label is refused (422): label that one first.
pub(crate) async fn add_variant(
    deps: &CatalogDeps,
    proof: &ManageProof,
    product_id: Uuid,
    input: VariantInput,
) -> Catalog<VariantView> {
    let variant = ValidVariant::parse(&input)?;
    let mut tx = write_tx(deps, proof).await?;
    lock_product(tx.conn(), product_id).await?;
    let id = variant.insert(tx.conn(), proof, product_id).await?;
    let view = visible_variant(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Fields to change; `None` keeps the current value, `Some(None)` clears.
/// `barcodes` replaces the set.
pub(crate) struct VariantPatch {
    pub label: Option<Option<String>>,
    pub weight_grams: Option<Option<i64>>,
    pub sale_price_cents: Option<i64>,
    pub barcodes: Option<Vec<String>>,
}

struct ValidPatch {
    label: Option<Option<VariantLabel>>,
    weight: Option<Option<WeightGrams>>,
    sale_price_cents: Option<i64>,
    barcodes: Option<Vec<Gtin>>,
}

impl ValidPatch {
    fn parse(patch: &VariantPatch) -> Result<Self, CatalogRuleError> {
        let label = patch
            .label
            .as_ref()
            .map(|l| VariantLabel::parse_optional(l.as_deref()));
        let weight = patch
            .weight_grams
            .map(|w| w.map(WeightGrams::parse).transpose());
        let price = patch
            .sale_price_cents
            .map(|cents| sale_price(cents).map(|m| m.cents()));
        Ok(Self {
            label: label.transpose()?,
            weight: weight.transpose()?,
            sale_price_cents: price.transpose()?,
            barcodes: patch.barcodes.as_deref().map(parse_barcodes).transpose()?,
        })
    }

    fn changes(&self) -> VariantChanges<'_> {
        VariantChanges {
            label: self
                .label
                .as_ref()
                .map(|l| l.as_ref().map(VariantLabel::as_str)),
            weight_grams: self.weight.map(|w| w.map(WeightGrams::grams)),
            sale_price_cents: self.sale_price_cents,
        }
    }
}

/// A price change lands in the history (same transaction, trigger); an
/// unchanged price adds nothing.
pub(crate) async fn update_variant(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
    patch: VariantPatch,
) -> Catalog<VariantView> {
    let patch = ValidPatch::parse(&patch)?;
    let mut tx = write_tx(deps, proof).await?;
    lock_variant_product(tx.conn(), id).await?;
    variants::update(tx.conn(), id, &patch.changes()).await?;
    if let Some(codes) = &patch.barcodes {
        let tenant_id = proof.context().tenant_id();
        barcodes::replace(tx.conn(), tenant_id, id, &code_strs(codes)).await?;
    }
    let view = visible_variant(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Archiving the product's last active variant is refused at commit (409).
pub(crate) async fn set_variant_archived(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
    archived: bool,
) -> Catalog<VariantView> {
    let mut tx = write_tx(deps, proof).await?;
    lock_variant_product(tx.conn(), id).await?;
    variants::set_archived(tx.conn(), id, archived).await?;
    let view = visible_variant(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

pub(crate) async fn price_history(
    deps: &CatalogDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Catalog<Vec<PriceChangeView>> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    visible_variant(tx.conn(), id).await?;
    let history = variants::prices(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(history)
}

/// Locks the variant's product (serializes writes to one product) or 404.
async fn lock_variant_product(conn: &mut PgConnection, id: Uuid) -> Catalog<Uuid> {
    let product_id = variants::product_of(conn, id)
        .await?
        .ok_or_else(|| CatalogError::not_found("variant", id))?;
    lock_product(conn, product_id).await?;
    Ok(product_id)
}

/// Locks a visible product for the rest of the transaction, or 404.
pub(crate) async fn lock_product(conn: &mut PgConnection, id: Uuid) -> Catalog<()> {
    if products::lock(conn, id).await? {
        return Ok(());
    }
    Err(CatalogError::not_found("product", id))
}

pub(crate) async fn visible_variant(conn: &mut PgConnection, id: Uuid) -> Catalog<VariantView> {
    let found = variants::find(conn, id).await?;
    found
        .map(|(_, view)| view)
        .ok_or_else(|| CatalogError::not_found("variant", id))
}
