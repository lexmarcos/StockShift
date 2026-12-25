//! The closed permission catalog. Mirrors the `permissions` table (migration
//! 0002); a test fails when the two drift. Adding a permission = one line here
//! plus an INSERT in a new migration.

/// What a handler requires: `Authorized<require::UsersManage>`. The marker
/// types exist so a missing permission is a compile error, not a runtime typo.
pub trait RequiredPermission {
    const PERMISSION: Permission;
}

macro_rules! permission_catalog {
    ($($variant:ident => $code:literal),+ $(,)?) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub enum Permission {
            $($variant),+
        }

        impl Permission {
            pub const ALL: &'static [Permission] = &[$(Permission::$variant),+];

            /// Stable code stored in the database (`role_permissions.permission`).
            pub const fn code(self) -> &'static str {
                match self {
                    $(Permission::$variant => $code),+
                }
            }

            /// `None` for codes this build doesn't know: callers deny, never panic.
            pub fn from_code(code: &str) -> Option<Self> {
                match code {
                    $($code => Some(Permission::$variant),)+
                    _ => None,
                }
            }
        }

        /// Marker types for `Authorized<P>`, one per permission.
        pub mod require {
            $(
                #[derive(Debug)]
                pub struct $variant;

                impl super::RequiredPermission for $variant {
                    const PERMISSION: super::Permission = super::Permission::$variant;
                }
            )+
        }
    };
}

permission_catalog! {
    UsersManage => "users.manage",
    RolesManage => "roles.manage",
    CatalogManage => "catalog.manage",
    StoresManage => "stores.manage",
    StockManage => "stock.manage",
    SalesCreate => "sales.create",
    SalesCancel => "sales.cancel",
    CostsView => "costs.view",
    SettingsManage => "settings.manage",
    ReportsView => "reports.view",
}
