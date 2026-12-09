//! Stores and their members. Names unique per company ignoring case
//! (`stores_name_key`); archived, never deleted; a store with units in
//! stock can't be archived (SSSTA, 0014).

use std::collections::BTreeSet;

use catalog_domain::CatalogName;
use platform::auth::AuthContext;
use platform::auth::extract::{AnyOf, Authorized};
use platform::auth::permission::require::{StoresManage, UsersManage};
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::error::{Inventory, InventoryError};
use super::views::{Store, StoreMember};
use super::{InventoryDeps, begin};
use crate::infra::stores;

pub(crate) type StoresProof = Authorized<StoresManage>;
/// Reading members and a user's stores: store managers and user managers.
pub(crate) type MembersReadProof = Authorized<AnyOf<StoresManage, UsersManage>>;

pub(crate) async fn list_stores(deps: &InventoryDeps, auth: &AuthContext) -> Inventory<Vec<Store>> {
    let mut tx = begin(deps, auth).await?;
    let all = stores::list(tx.conn(), None).await?;
    tx.commit().await?;
    Ok(all)
}

pub(crate) async fn create_store(
    deps: &InventoryDeps,
    proof: &StoresProof,
    name: &str,
) -> Inventory<Store> {
    let name =
        CatalogName::parse("name", name).map_err(inventory_domain::InventoryRuleError::from)?;
    let mut tx = begin(deps, proof.context()).await?;
    let id = Uuid::now_v7();
    stores::insert(tx.conn(), proof.context().tenant_id(), id, name.as_str()).await?;
    let store = visible_store(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(store)
}

pub(crate) async fn rename_store(
    deps: &InventoryDeps,
    proof: &StoresProof,
    id: Uuid,
    name: &str,
) -> Inventory<Store> {
    let name =
        CatalogName::parse("name", name).map_err(inventory_domain::InventoryRuleError::from)?;
    let mut tx = begin(deps, proof.context()).await?;
    if !stores::rename(tx.conn(), id, name.as_str()).await? {
        return Err(InventoryError::not_found("store", id));
    }
    commit_with_store(tx, id).await
}

pub(crate) async fn set_archived(
    deps: &InventoryDeps,
    proof: &StoresProof,
    id: Uuid,
    archived: bool,
) -> Inventory<Store> {
    let mut tx = begin(deps, proof.context()).await?;
    if !stores::set_archived(tx.conn(), id, archived).await? {
        return Err(InventoryError::not_found("store", id));
    }
    commit_with_store(tx, id).await
}

pub(crate) async fn members(
    deps: &InventoryDeps,
    proof: &MembersReadProof,
    store: Uuid,
) -> Inventory<Vec<StoreMember>> {
    let mut tx = begin(deps, proof.context()).await?;
    require_store(tx.conn(), store).await?;
    let list = stores::members(tx.conn(), store).await?;
    tx.commit().await?;
    Ok(list)
}

/// Makes `user_ids` the store's members. Only changed rows are touched, so
/// a member who outranks the caller blocks only their own removal, and
/// removals run before additions (a swap is judged on the set as it was).
pub(crate) async fn replace_members(
    deps: &InventoryDeps,
    proof: &StoresProof,
    store: Uuid,
    user_ids: &[Uuid],
) -> Inventory<Vec<StoreMember>> {
    let wanted: BTreeSet<Uuid> = user_ids.iter().copied().collect();
    let mut tx = begin(deps, proof.context()).await?;
    require_store(tx.conn(), store).await?;
    require_users(tx.conn(), &wanted).await?;
    let current: BTreeSet<Uuid> = stores::member_ids(tx.conn(), store)
        .await?
        .into_iter()
        .collect();
    let removed: Vec<Uuid> = current.difference(&wanted).copied().collect();
    let added: Vec<Uuid> = wanted.difference(&current).copied().collect();
    stores::remove_members(tx.conn(), store, &removed).await?;
    stores::add_members(tx.conn(), store, &added).await?;
    let list = stores::members(tx.conn(), store).await?;
    tx.commit().await?;
    Ok(list)
}

/// The stores `user` may access, among those the caller can see.
pub(crate) async fn stores_of_user(
    deps: &InventoryDeps,
    proof: &MembersReadProof,
    user: Uuid,
) -> Inventory<Vec<Store>> {
    let mut tx = begin(deps, proof.context()).await?;
    require_users(tx.conn(), &BTreeSet::from([user])).await?;
    let list = stores::of_user(tx.conn(), user).await?;
    tx.commit().await?;
    Ok(list)
}

/// 404 unless the caller can see `store`.
pub(crate) async fn require_store(
    conn: &mut PgConnection,
    store: Uuid,
) -> Inventory<super::views::StoreRef> {
    stores::store_ref(conn, store)
        .await?
        .ok_or_else(|| InventoryError::not_found("store", store))
}

async fn require_users(conn: &mut PgConnection, ids: &BTreeSet<Uuid>) -> Inventory<()> {
    let wanted: Vec<Uuid> = ids.iter().copied().collect();
    let visible: BTreeSet<Uuid> = stores::visible_users(conn, &wanted)
        .await?
        .into_iter()
        .collect();
    match ids.difference(&visible).next() {
        Some(missing) => Err(InventoryError::not_found("user", missing)),
        None => Ok(()),
    }
}

async fn visible_store(conn: &mut PgConnection, id: Uuid) -> Inventory<Store> {
    let found = stores::list(conn, Some(id)).await?.into_iter().next();
    found.ok_or_else(|| InventoryError::not_found("store", id))
}

async fn commit_with_store(mut tx: TenantTx, id: Uuid) -> Inventory<Store> {
    let store = visible_store(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(store)
}
