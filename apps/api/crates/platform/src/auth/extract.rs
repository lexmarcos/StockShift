//! Axum extractors. A handler states what it needs in its signature:
//! - `AuthContext`: any logged-in user who doesn't owe a password change;
//! - `Authorized<require::X>`: same, plus permission X (403 otherwise);
//! - `AnySession`: logged in, even with a pending password change (only for
//!   `me`, logout and change-password).
//!
//! A handler with none of these is public — the anonymous-route test lists them.

use std::marker::PhantomData;

use axum::extract::{FromRef, FromRequestParts};
use axum::http::request::Parts;

use crate::auth::AuthContext;
use crate::auth::cookie::SessionCookie;
use crate::auth::permission::RequiredPermission;
use crate::auth::store::AuthStore;
use crate::http::AppError;

/// A logged-in user, whether or not they still owe a password change.
#[derive(Debug, Clone)]
pub struct AnySession(pub AuthContext);

impl<S> FromRequestParts<S> for AnySession
where
    AuthStore: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Some(token) = SessionCookie::read(&parts.headers) else {
            return Err(AppError::Unauthorized);
        };
        let token = token.map_err(|_| AppError::Unauthorized)?;
        let store = AuthStore::from_ref(state);
        let context = store
            .resolve_session(&token.hash())
            .await
            .map_err(|error| AppError::Internal(error.to_string()))?
            .ok_or(AppError::Unauthorized)?;
        record_caller(&context);
        Ok(Self(context))
    }
}

impl<S> FromRequestParts<S> for AuthContext
where
    AuthStore: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let AnySession(context) = AnySession::from_request_parts(parts, state).await?;
        if context.must_change_password() {
            return Err(AppError::Forbidden("password change required"));
        }
        Ok(context)
    }
}

/// What `Authorized<P>` checks: one permission (`require::X`) or a
/// combination such as [`AnyOf`].
pub trait PermissionRule {
    fn is_met(context: &AuthContext) -> bool;
    /// The 403 for a caller who doesn't meet the rule; names what's missing.
    fn rejection() -> AppError;
}

impl<P: RequiredPermission> PermissionRule for P {
    fn is_met(context: &AuthContext) -> bool {
        context.has(P::PERMISSION)
    }

    fn rejection() -> AppError {
        AppError::MissingPermission(P::PERMISSION.code())
    }
}

/// Met by holding either permission. For read-only views two kinds of
/// manager both need, e.g. the role list (users.manage to assign roles,
/// roles.manage to edit them):
///
/// ```ignore
/// async fn list(proof: Authorized<AnyOf<require::UsersManage, require::RolesManage>>) { .. }
/// ```
#[derive(Debug)]
pub struct AnyOf<A, B>(PhantomData<(A, B)>);

impl<A: RequiredPermission, B: RequiredPermission> PermissionRule for AnyOf<A, B> {
    fn is_met(context: &AuthContext) -> bool {
        context.has(A::PERMISSION) || context.has(B::PERMISSION)
    }

    fn rejection() -> AppError {
        AppError::MissingAnyPermission(A::PERMISSION.code(), B::PERMISSION.code())
    }
}

/// Proof that the caller meets permission rule `P`. Use cases take it (or its
/// context) as a parameter, so they can't be called without the check.
#[derive(Debug)]
pub struct Authorized<P> {
    context: AuthContext,
    permission: PhantomData<P>,
}

impl<P> Authorized<P> {
    pub fn context(&self) -> &AuthContext {
        &self.context
    }
}

impl<S, P> FromRequestParts<S> for Authorized<P>
where
    AuthStore: FromRef<S>,
    S: Send + Sync,
    P: PermissionRule + Send,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let context = AuthContext::from_request_parts(parts, state).await?;
        if !P::is_met(&context) {
            return Err(P::rejection());
        }
        Ok(Self {
            context,
            permission: PhantomData,
        })
    }
}

/// Fills the request span's `tenant_id`/`user_id` (declared empty by the
/// server's trace layer) so every log line of this request carries them.
fn record_caller(context: &AuthContext) {
    let span = tracing::Span::current();
    span.record("tenant_id", tracing::field::display(context.tenant_id()));
    span.record("user_id", tracing::field::display(context.user_id()));
}
