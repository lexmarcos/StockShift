use kernel::{TenantId, UserId};

/// Who is calling. Only the auth layer (JWT extractor, not built yet) may
/// create one, so a handler can't invent a tenant to read another's data.
#[derive(Debug, Clone)]
pub struct AuthContext {
    tenant_id: TenantId,
    user_id: UserId,
}

impl AuthContext {
    // pub(crate) on purpose: widen only through the JWT extractor.
    #[cfg_attr(
        not(feature = "test-support"),
        expect(dead_code, reason = "caller is the JWT extractor, not written yet")
    )]
    pub(crate) fn new(tenant_id: TenantId, user_id: UserId) -> Self {
        Self { tenant_id, user_id }
    }

    pub fn tenant_id(&self) -> TenantId {
        self.tenant_id
    }

    pub fn user_id(&self) -> UserId {
        self.user_id
    }

    /// Test-only constructor. Behind the `test-support` feature, which only
    /// `[dev-dependencies]` may enable (guard: bin/server/tests/workspace_guards.rs).
    #[cfg(feature = "test-support")]
    pub fn for_tests(tenant_id: TenantId, user_id: UserId) -> Self {
        Self::new(tenant_id, user_id)
    }
}

pub mod password;
pub mod session_token;
