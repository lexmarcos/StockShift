//! User management for holders of `users.manage`: list, create with a
//! temporary password, rename, change roles, disable/enable, reset password.
//!
//! Escalation, the last-owner rule and session revocation are enforced by
//! the database (migration 0006); errors arrive through `ManageError`.

use std::collections::BTreeSet;

use identity_domain::{Email, Name};
use platform::auth::extract::Authorized;
use platform::auth::password::{PasswordHash, RevealedPassword, TemporaryPassword};
use platform::auth::permission::require::UsersManage;
use platform::db::TenantTx;
use sqlx::PgConnection;
use uuid::Uuid;

use super::IdentityDeps;
use super::manage::{ManageError, Managed};
use super::views::{UserStatus, UserView};
use crate::infra::{roles, users};

type Proof = Authorized<UsersManage>;

pub(crate) async fn list_users(deps: &IdentityDeps, proof: &Proof) -> Managed<Vec<UserView>> {
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    let all = users::list(tx.conn()).await?;
    tx.commit().await?;
    Ok(all)
}

pub(crate) async fn show_user(deps: &IdentityDeps, proof: &Proof, id: Uuid) -> Managed<UserView> {
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    let user = visible_user(tx.conn(), id).await?;
    tx.commit().await?;
    Ok(user)
}

pub(crate) struct NewUser {
    pub email: String,
    pub display_name: String,
    pub role_ids: Vec<Uuid>,
}

/// The new user and the temporary password the manager hands over. The
/// password is in no log and nowhere else: only its hash is stored.
#[derive(Debug)]
pub(crate) struct CreatedUser {
    pub user: UserView,
    pub temporary_password: RevealedPassword,
}

/// Creates a user of the caller's company holding `role_ids`, with a
/// server-generated temporary password they must replace on first login.
pub(crate) async fn create_user(
    deps: &IdentityDeps,
    proof: &Proof,
    input: NewUser,
) -> Managed<CreatedUser> {
    let email = Email::parse(&input.email)?;
    let display_name = Name::parse("display_name", &input.display_name)?;
    let (temporary, hash) = issue_temporary_password(deps).await?;
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    let role_ids = existing_roles(tx.conn(), &input.role_ids).await?;
    let id = Uuid::now_v7();
    let row = users::NewUserRow {
        id,
        tenant_id: proof.context().tenant_id(),
        email: email.as_str(),
        display_name: display_name.as_str(),
        password_hash: &hash,
    };
    users::insert(tx.conn(), row).await?;
    let user = assign_roles(&mut tx, id, &role_ids).await?;
    tx.commit().await?;
    let temporary_password = temporary.reveal();
    Ok(CreatedUser {
        user,
        temporary_password,
    })
}

/// Makes `role_ids` (already checked to exist) the user's role set and
/// returns the user as it now is.
async fn assign_roles(tx: &mut TenantTx, id: Uuid, role_ids: &[Uuid]) -> Managed<UserView> {
    let tenant_id = tx.auth().tenant_id();
    users::replace_roles(tx.conn(), tenant_id, id, role_ids).await?;
    visible_user(tx.conn(), id).await
}

/// Fields to change; `None` keeps the current value. `role_ids` replaces
/// the whole set.
pub(crate) struct UserChanges {
    pub display_name: Option<String>,
    pub role_ids: Option<Vec<Uuid>>,
}

pub(crate) async fn update_user(
    deps: &IdentityDeps,
    proof: &Proof,
    id: Uuid,
    changes: UserChanges,
) -> Managed<UserView> {
    if changes.role_ids.is_some() {
        refuse_self(
            proof,
            id,
            "you can't change your own roles; ask another manager",
        )?;
    }
    let display_name = changes
        .display_name
        .map(|name| Name::parse("display_name", &name))
        .transpose()?;
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    let mut user = visible_user(tx.conn(), id).await?;
    if let Some(name) = display_name {
        users::set_display_name(tx.conn(), id, name.as_str()).await?;
        user = visible_user(tx.conn(), id).await?;
    }
    if let Some(wanted) = changes.role_ids {
        let role_ids = existing_roles(tx.conn(), &wanted).await?;
        user = assign_roles(&mut tx, id, &role_ids).await?;
    }
    tx.commit().await?;
    Ok(user)
}

/// Disabling ends every session of the user at once (database trigger), and
/// they can't log in until enabled again; old sessions stay dead.
pub(crate) async fn set_user_status(
    deps: &IdentityDeps,
    proof: &Proof,
    id: Uuid,
    status: UserStatus,
) -> Managed<()> {
    if status == UserStatus::Disabled {
        refuse_self(proof, id, "you can't disable yourself")?;
    }
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    if !users::set_status(tx.conn(), id, status).await? {
        return Err(not_found_user(id));
    }
    tx.commit().await?;
    Ok(())
}

/// Issues a new temporary password: the old one stops working, every
/// session of the user ends (database trigger) and they must change it on
/// the next login.
pub(crate) async fn reset_password(
    deps: &IdentityDeps,
    proof: &Proof,
    id: Uuid,
) -> Managed<RevealedPassword> {
    // Your own password goes through /auth/password, which asks for the
    // current one: a stolen session must not be able to replace it.
    refuse_self(
        proof,
        id,
        "change your own password with POST /auth/password",
    )?;
    let (temporary, hash) = issue_temporary_password(deps).await?;
    let mut tx = TenantTx::begin(&deps.db, proof.context()).await?;
    if !users::set_temporary_password(tx.conn(), id, &hash).await? {
        return Err(not_found_user(id));
    }
    tx.commit().await?;
    Ok(temporary.reveal())
}

async fn issue_temporary_password(
    deps: &IdentityDeps,
) -> Managed<(TemporaryPassword, PasswordHash)> {
    let temporary = TemporaryPassword::generate()?;
    let hash = deps.hasher.hash(temporary.password()).await?;
    Ok((temporary, hash))
}

fn refuse_self(proof: &Proof, id: Uuid, rule: &'static str) -> Managed<()> {
    if proof.context().user_id().as_uuid() == id {
        return Err(ManageError::SelfAction(rule));
    }
    Ok(())
}

async fn visible_user(conn: &mut PgConnection, id: Uuid) -> Managed<UserView> {
    users::find(conn, id).await?.ok_or(not_found_user(id))
}

fn not_found_user(id: Uuid) -> ManageError {
    ManageError::NotFound {
        resource: "user",
        id,
    }
}

/// `wanted`, deduplicated, after checking each is a role of the caller's
/// company. Another company's role looks exactly like an unknown one (404).
async fn existing_roles(conn: &mut PgConnection, wanted: &[Uuid]) -> Managed<Vec<Uuid>> {
    let wanted: BTreeSet<Uuid> = wanted.iter().copied().collect();
    let ids: Vec<Uuid> = wanted.iter().copied().collect();
    let found: BTreeSet<Uuid> = roles::existing(conn, &ids).await?.into_iter().collect();
    match wanted.difference(&found).next() {
        Some(&missing) => Err(ManageError::NotFound {
            resource: "role",
            id: missing,
        }),
        None => Ok(ids),
    }
}
