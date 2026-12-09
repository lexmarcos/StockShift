//! Categories: two levels (category → subcategory), names unique among
//! siblings ignoring case; deletable only without products or children.

use catalog_domain::CatalogName;
use platform::auth::AuthContext;
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::error::{Catalog, CatalogError};
use super::views::CategoryNode;
use super::{CatalogDeps, ManageProof, delete_and_commit, write_tx};
use crate::infra::categories::{self, CategoryRow};

/// Offered by "Adicionar categorias sugeridas": (category, subcategories).
pub(crate) const SUGGESTED_CATEGORIES: [(&str, &[&str]); 6] = [
    ("Perfumes", &["Masculino", "Feminino"]),
    ("Hidratantes", &["Masculino", "Feminino"]),
    ("Maquiagem", &[]),
    ("Cabelos", &[]),
    ("Sabonetes", &[]),
    ("Infantil", &[]),
];

pub(crate) async fn list_categories(
    deps: &CatalogDeps,
    auth: &AuthContext,
) -> Catalog<Vec<CategoryNode>> {
    let mut tx = TenantTx::begin(&deps.db, auth).await?;
    let rows = categories::fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(build_tree(rows))
}

pub(crate) struct NewCategory {
    pub name: String,
    pub parent_id: Option<Uuid>,
}

/// Creates a category, or a subcategory under `parent_id` (which must be a
/// top-level category: 422 otherwise, from the database's depth rule).
pub(crate) async fn create_category(
    deps: &CatalogDeps,
    proof: &ManageProof,
    input: NewCategory,
) -> Catalog<CategoryNode> {
    let name = CatalogName::parse("name", &input.name)?;
    let mut tx = write_tx(deps, proof).await?;
    if let Some(parent) = input.parent_id {
        require_visible(tx.conn(), parent).await?;
    }
    let id = Uuid::now_v7();
    let tenant_id = proof.context().tenant_id();
    categories::insert(tx.conn(), tenant_id, id, input.parent_id, name.as_str()).await?;
    let node = visible_node(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(node)
}

/// Adds the suggested categories and subcategories the company doesn't
/// have yet (idempotent) and returns the full tree.
pub(crate) async fn add_suggested_categories(
    deps: &CatalogDeps,
    proof: &ManageProof,
) -> Catalog<Vec<CategoryNode>> {
    let mut tx = write_tx(deps, proof).await?;
    let tenant_id = proof.context().tenant_id();
    let tops: Vec<&str> = SUGGESTED_CATEGORIES.iter().map(|(name, _)| *name).collect();
    categories::insert_missing(tx.conn(), tenant_id, None, &tops).await?;
    for (top, children) in SUGGESTED_CATEGORIES.iter().filter(|(_, c)| !c.is_empty()) {
        let parent = categories::top_level_named(tx.conn(), top).await?;
        categories::insert_missing(tx.conn(), tenant_id, parent, children).await?;
    }
    let rows = categories::fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(build_tree(rows))
}

pub(crate) async fn rename_category(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
    name: &str,
) -> Catalog<CategoryNode> {
    let name = CatalogName::parse("name", name)?;
    let mut tx = write_tx(deps, proof).await?;
    if !categories::rename(tx.conn(), id, name.as_str()).await? {
        return Err(CatalogError::not_found("category", id));
    }
    let node = visible_node(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(node)
}

pub(crate) async fn delete_category(
    deps: &CatalogDeps,
    proof: &ManageProof,
    id: Uuid,
) -> Catalog<()> {
    let tx = write_tx(deps, proof).await?;
    let hint = "it has products or subcategories; move or delete them first";
    let sql = "DELETE FROM categories WHERE id = $1";
    delete_and_commit(tx, sql, "category", id, hint).await
}

pub(crate) async fn require_visible(conn: &mut PgConnection, id: Uuid) -> Catalog<()> {
    if categories::is_visible(conn, id).await? {
        return Ok(());
    }
    Err(CatalogError::not_found("category", id))
}

async fn visible_node(conn: &mut PgConnection, id: Uuid) -> Catalog<CategoryNode> {
    let tree = build_tree(categories::fetch_all(conn).await?);
    let mut nodes = tree.into_iter().flat_map(|top| {
        let children = top.children.clone();
        std::iter::once(top).chain(children)
    });
    nodes
        .find(|node| node.id == id)
        .ok_or_else(|| CatalogError::not_found("category", id))
}

/// Flat rows (already sorted by name) → top-level nodes with their
/// children, both levels in that order.
fn build_tree(rows: Vec<CategoryRow>) -> Vec<CategoryNode> {
    let (tops, subs): (Vec<CategoryRow>, Vec<CategoryRow>) =
        rows.into_iter().partition(|row| row.2.is_none());
    tops.into_iter()
        .map(|(id, name, parent_id, product_count)| CategoryNode {
            children: subs.iter().filter(|s| s.2 == Some(id)).map(leaf).collect(),
            id,
            name,
            parent_id,
            product_count,
        })
        .collect()
}

fn leaf(row: &CategoryRow) -> CategoryNode {
    CategoryNode {
        id: row.0,
        name: row.1.clone(),
        parent_id: row.2,
        product_count: row.3,
        children: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subcategories_nest_under_their_parent_in_order() {
        let (perfumes, feminino, masculino) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let rows = vec![
            (feminino, "Feminino".to_owned(), Some(perfumes), 2),
            (masculino, "Masculino".to_owned(), Some(perfumes), 1),
            (perfumes, "Perfumes".to_owned(), None, 3),
        ];

        let tree = build_tree(rows);

        assert_eq!(tree.len(), 1);
        let children: Vec<Uuid> = tree[0].children.iter().map(|c| c.id).collect();
        assert_eq!(children, [feminino, masculino]);
    }
}
