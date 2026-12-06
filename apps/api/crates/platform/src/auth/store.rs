//! The pre-tenant door: the only path to the `auth_*` SECURITY DEFINER
//! functions (migration 0002). Every call runs in a transaction switched to
//! `stockshift_app`, which can execute those functions and touch nothing else
//! in the identity tables, so this door can't be used to read across tenants.

use std::collections::BTreeSet;

use kernel::{TenantId, UserId};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::auth::AuthContext;
use crate::auth::permission::Permission;
use crate::auth::session_token::TokenHash;
use crate::db::{Database, DbError, SET_APP_ROLE};

#[derive(Debug, Clone)]
pub struct AuthStore {
    db: Database,
}

type ResolvedRow = (Uuid, Uuid, bool, Vec<String>);

impl AuthStore {
    pub fn new(db: Database) -> Self {
        Self { db }
    }

    /// Who owns this session, or `None` when it's unknown, revoked, expired,
    /// idle too long, or its user is disabled.
    ///
    /// ```ignore
    /// let context = store.resolve_session(&token.hash()).await?;
    /// ```
    pub async fn resolve_session(&self, hash: &TokenHash) -> Result<Option<AuthContext>, DbError> {
        let mut tx = self.begin().await?;
        let row: Option<ResolvedRow> = sqlx::query_as(
            "SELECT user_id, tenant_id, must_change_password, permissions
             FROM auth_resolve_session($1)",
        )
        .bind(hash.as_bytes().as_slice())
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?; // keeps the last_seen_at touch
        Ok(row.map(context_from_row))
    }

    pub async fn revoke_session(&self, hash: &TokenHash) -> Result<(), DbError> {
        let mut tx = self.begin().await?;
        sqlx::query("SELECT auth_revoke_session($1)")
            .bind(hash.as_bytes().as_slice())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Same role switch as TenantTx, without a tenant: RLS hides every tenant row.
    async fn begin(&self) -> Result<Transaction<'static, Postgres>, DbError> {
        let mut tx = self.db.pool().begin().await?;
        sqlx::query(SET_APP_ROLE).execute(&mut *tx).await?;
        Ok(tx)
    }
}

fn context_from_row((user_id, tenant_id, must_change, codes): ResolvedRow) -> AuthContext {
    AuthContext::new(
        TenantId::from_uuid(tenant_id),
        UserId::from_uuid(user_id),
        known_permissions(&codes),
        must_change,
    )
}

/// Unknown codes (a newer migration than this binary) are dropped, which
/// denies them: fail closed, never panic.
fn known_permissions(codes: &[String]) -> BTreeSet<Permission> {
    codes
        .iter()
        .filter_map(|code| {
            let known = Permission::from_code(code);
            if known.is_none() {
                tracing::warn!(%code, "ignoring unknown permission code from database");
            }
            known
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tests connect as a superuser and the auth_* functions are SECURITY
    /// DEFINER, so behaviour alone can't show the switch happened: ask Postgres.
    #[sqlx::test(migrations = "../../migrations")]
    async fn the_door_runs_as_the_app_role(pool: sqlx::PgPool) {
        let store = AuthStore::new(Database::from_pool(pool));
        let mut tx = store.begin().await.unwrap();

        let (role,): (String,) = sqlx::query_as("SELECT current_user::text")
            .fetch_one(&mut *tx)
            .await
            .unwrap();

        assert_eq!(role, "stockshift_app");
    }
}
