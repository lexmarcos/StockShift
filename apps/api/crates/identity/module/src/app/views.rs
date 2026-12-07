//! What user and role management returns. Serialized as-is by the HTTP layer.

use platform::db::DbError;
use serde::Serialize;
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

/// Mirrors `users.status` (CHECK in migration 0002).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum UserStatus {
    Active,
    Disabled,
}

impl UserStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Disabled => "disabled",
        }
    }

    /// A value the CHECK should have rejected is corrupt data, not a 404.
    pub(crate) fn from_db(value: &str) -> Result<Self, DbError> {
        match value {
            "active" => Ok(Self::Active),
            "disabled" => Ok(Self::Disabled),
            other => Err(DbError::Corrupt(format!(
                "users.status {other:?}, expected active or disabled"
            ))),
        }
    }
}

/// Mirrors `roles.system_key` (CHECK in migration 0002): the default roles
/// every company starts with. `None` = a custom role.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SystemRole {
    /// Holds every permission implicitly; can't be renamed, edited or deleted.
    Owner,
    Manager,
    StockOperator,
    Seller,
}

impl SystemRole {
    pub(crate) fn from_db(value: Option<&str>) -> Result<Option<Self>, DbError> {
        let Some(value) = value else {
            return Ok(None);
        };
        match value {
            "owner" => Ok(Some(Self::Owner)),
            "manager" => Ok(Some(Self::Manager)),
            "stock_operator" => Ok(Some(Self::StockOperator)),
            "seller" => Ok(Some(Self::Seller)),
            other => Err(DbError::Corrupt(format!(
                "roles.system_key {other:?}, expected owner, manager, stock_operator or seller"
            ))),
        }
    }
}

/// A role as listed on a user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct RoleRef {
    pub id: Uuid,
    pub name: String,
    pub system_key: Option<SystemRole>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UserView {
    pub id: Uuid,
    pub email: String,
    pub display_name: String,
    pub status: UserStatus,
    /// True until the user replaces the temporary password they were given.
    pub must_change_password: bool,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    /// Sorted by name.
    pub roles: Vec<RoleRef>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RoleView {
    pub id: Uuid,
    pub name: String,
    pub system_key: Option<SystemRole>,
    /// Permission codes, sorted. The owner role lists the whole catalog: it
    /// holds every permission implicitly, including ones added later.
    pub permissions: Vec<String>,
    /// Users holding this role (active or not). Only unassigned roles can be deleted.
    pub user_count: i64,
}
