use std::collections::BTreeSet;

use kernel::{TenantId, UserId};

use crate::auth::permission::Permission;

pub mod cookie;
pub mod cost;
pub mod extract;
pub mod permission;
pub mod store;

/// Who is calling and what they may do. Only the session resolver in this
/// crate builds one, so a handler can't invent a tenant or a permission.
#[derive(Debug, Clone)]
pub struct AuthContext {
    tenant_id: TenantId,
    user_id: UserId,
    permissions: BTreeSet<Permission>,
    must_change_password: bool,
}

impl AuthContext {
    // pub(crate) on purpose: widen only through the session resolver.
    pub(crate) fn new(
        tenant_id: TenantId,
        user_id: UserId,
        permissions: BTreeSet<Permission>,
        must_change_password: bool,
    ) -> Self {
        Self {
            tenant_id,
            user_id,
            permissions,
            must_change_password,
        }
    }

    pub fn tenant_id(&self) -> TenantId {
        self.tenant_id
    }

    pub fn user_id(&self) -> UserId {
        self.user_id
    }

    pub fn has(&self, permission: Permission) -> bool {
        self.permissions.contains(&permission)
    }

    pub fn permissions(&self) -> impl Iterator<Item = Permission> + '_ {
        self.permissions.iter().copied()
    }

    pub fn must_change_password(&self) -> bool {
        self.must_change_password
    }

    /// Test-only constructor. Behind the `test-support` feature, which only
    /// `[dev-dependencies]` may enable (guard: bin/server/tests/workspace_guards.rs).
    #[cfg(feature = "test-support")]
    pub fn for_tests(tenant_id: TenantId, user_id: UserId) -> Self {
        Self::new(tenant_id, user_id, BTreeSet::new(), false)
    }
}

pub mod password;
pub mod session_token;
