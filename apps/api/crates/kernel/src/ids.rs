/// Declares a UUID newtype so ids of different entities can't be swapped by accident.
///
/// ```ignore
/// define_id!(WarehouseId);
/// let id = WarehouseId::generate();
/// ```
#[macro_export]
macro_rules! define_id {
    ($name:ident) => {
        #[derive(
            Debug,
            Clone,
            Copy,
            PartialEq,
            Eq,
            Hash,
            PartialOrd,
            Ord,
            ::serde::Serialize,
            ::serde::Deserialize,
        )]
        #[serde(transparent)]
        pub struct $name(::uuid::Uuid);

        impl $name {
            /// New time-ordered (v7) id, so inserts stay index-friendly.
            pub fn generate() -> Self {
                Self(::uuid::Uuid::now_v7())
            }

            pub fn from_uuid(value: ::uuid::Uuid) -> Self {
                Self(value)
            }

            pub fn as_uuid(&self) -> ::uuid::Uuid {
                self.0
            }
        }

        impl ::std::fmt::Display for $name {
            fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
                self.0.fmt(f)
            }
        }
    };
}

define_id!(TenantId);
define_id!(UserId);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_ids_are_unique() {
        assert_ne!(TenantId::generate(), TenantId::generate());
    }

    #[test]
    fn id_serializes_as_bare_uuid() {
        let uuid = uuid::Uuid::now_v7();
        let json = serde_json::to_string(&TenantId::from_uuid(uuid)).unwrap();
        assert_eq!(json, format!("\"{uuid}\""));
    }
}
