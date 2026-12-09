//! Products: name, description, brand, category, tags; archived, never
//! deleted. A product is created with its variants in one transaction (the
//! database refuses a product without an active variant at commit).

use catalog_domain::{
    CatalogName, CatalogRuleError, Description, Gtin, ProductName, check_new_variants,
    parse_tag_names,
};
use platform::auth::AuthContext;
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::error::{Catalog, CatalogError};
use super::variants::{ValidVariant, VariantInput};
use super::views::ProductView;
use super::{CatalogDeps, ManageProof, brands, categories, write_tx};
use crate::infra::products::{self, ProductChanges, ProductFields};
use crate::infra::{photos, tags, variants};

pub(crate) struct NewProduct {
    pub name: String,
    pub description: Option<String>,
    pub brand_id: Option<Uuid>,
    pub category_id: Option<Uuid>,
    pub tags: Vec<String>,
    pub variants: Vec<VariantInput>,
}

struct ValidProduct {
    name: ProductName,
    description: Option<Description>,
    tags: Vec<CatalogName>,
    variants: Vec<ValidVariant>,
}

impl ValidProduct {
    fn parse(input: &NewProduct) -> Result<Self, CatalogRuleError> {
        let variants = input
            .variants
            .iter()
            .map(ValidVariant::parse)
            .collect::<Result<Vec<_>, _>>()?;
        let labels: Vec<_> = variants.iter().map(|v| v.label.as_ref()).collect();
        let codes: Vec<&Gtin> = variants.iter().flat_map(|v| &v.barcodes).collect();
        check_new_variants(&labels, &codes)?;
        Ok(Self {
            name: ProductName::parse(&input.name)?,
            description: Description::parse_optional(input.description.as_deref())?,
            tags: parse_tag_names(&input.tags)?,
            variants,
        })
    }
}

pub(crate) async fn create_product(
    deps: &CatalogDeps,
    proof: &ManageProof,
    input: NewProduct,
) -> Catalog<ProductView> {
    let valid = ValidProduct::parse(&input)?;
    let mut tx = write_tx(deps, proof).await?;
    require_references(tx.conn(), input.brand_id, input.category_id).await?;
    let id = Uuid::now_v7();
    let fields = ProductFields {
        name: valid.name.as_str(),
        description: valid.description.as_ref().map(Description::as_str),
        brand_id: input.brand_id,
        category_id: input.category_id,
    };
    products::insert(tx.conn(), proof.context().tenant_id(), id, &fields).await?;
    for variant in &valid.variants {
        variant.insert(tx.conn(), proof, id).await?;
    }
    set_tags(tx.conn(), proof, id, &valid.tags).await?;
    let view = load_product(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Brand and category ids from the body must be visible (another
/// company's id is a 404, like an unknown one).
async fn require_references(
    conn: &mut PgConnection,
    brand_id: Option<Uuid>,
    category_id: Option<Uuid>,
) -> Catalog<()> {
    if let Some(brand) = brand_id {
        brands::require_visible(conn, brand).await?;
    }
    if let Some(category) = category_id {
        categories::require_visible(conn, category).await?;
    }
    Ok(())
}

async fn set_tags(
    conn: &mut PgConnection,
    proof: &ManageProof,
    product_id: Uuid,
    names: &[CatalogName],
) -> Catalog<()> {
    let tenant_id = proof.context().tenant_id();
    let names: Vec<&str> = names.iter().map(CatalogName::as_str).collect();
    let ids = tags::ensure(conn, tenant_id, &names).await?;
    tags::replace_for_product(conn, tenant_id, product_id, &ids).await
}

/// Fields to change; `None` keeps the current value, `Some(None)` clears.
/// `tags` replaces the set.
pub(crate) struct ProductPatch {
    pub name: Option<String>,
    pub description: Option<Option<String>>,
    pub brand_id: Option<Option<Uuid>>,
    pub category_id: Option<Option<Uuid>>,
    pub tags: Option<Vec<String>>,
}

struct ValidPatch {
    name: Option<ProductName>,
    description: Option<Option<Description>>,
    tags: Option<Vec<CatalogName>>,
}

impl ValidPatch {
    fn parse(patch: &ProductPatch) -> Result<Self, CatalogRuleError> {
        let description = patch
            .description
            .as_ref()
            .map(|d| Description::parse_optional(d.as_deref()));
        Ok(Self {
            name: patch.name.as_deref().map(ProductName::parse).transpose()?,
            description: description.transpose()?,
            tags: patch.tags.as_deref().map(parse_tag_names).transpose()?,
        })
    }

    fn changes(
        &self,
        brand_id: Option<Option<Uuid>>,
        category_id: Option<Option<Uuid>>,
    ) -> ProductChanges<'_> {
        ProductChanges {
            name: self.name.as_ref().map(ProductName::as_str),
            description: self
                .description
                .as_ref()
                .map(|d| d.as_ref().map(Description::as_str)),
            brand_id,
            category_id,
        }
    }
}

pub(crate) async fn update_product(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
    patch: ProductPatch,
) -> Catalog<ProductView> {
    let valid = ValidPatch::parse(&patch)?;
    let mut tx = write_tx(deps, proof).await?;
    let (brand_id, category_id) = (patch.brand_id, patch.category_id);
    require_references(tx.conn(), brand_id.flatten(), category_id.flatten()).await?;
    if !products::update(tx.conn(), id, &valid.changes(brand_id, category_id)).await? {
        return Err(CatalogError::not_found("product", id));
    }
    if let Some(names) = valid.tags {
        set_tags(tx.conn(), proof, id, &names).await?;
    }
    let view = load_product(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

pub(crate) async fn set_product_archived(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
    archived: bool,
) -> Catalog<ProductView> {
    let mut tx = write_tx(deps, proof).await?;
    if !products::set_archived(tx.conn(), id, archived).await? {
        return Err(CatalogError::not_found("product", id));
    }
    let view = load_product(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

pub(crate) async fn show_product(
    deps: &CatalogDeps,
    auth: &AuthContext,
    id: Uuid,
) -> Catalog<ProductView> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let view = load_product(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(view)
}

/// The full product as the caller's company sees it, or 404.
pub(crate) async fn load_product(conn: &mut PgConnection, id: Uuid) -> Catalog<ProductView> {
    let core = products::find_core(conn, id)
        .await?
        .ok_or_else(|| CatalogError::not_found("product", id))?;
    let variants = variants::for_products(conn, &[id]).await?;
    Ok(ProductView {
        id: core.id,
        name: core.name,
        description: core.description,
        brand: core.brand,
        category: core.category,
        tags: tags::for_product(conn, id).await?,
        photos: photos::for_product(conn, id).await?,
        variants: variants.into_iter().map(|(_, v)| v).collect(),
        archived: core.archived,
        created_at: core.created_at,
        updated_at: core.updated_at,
    })
}
