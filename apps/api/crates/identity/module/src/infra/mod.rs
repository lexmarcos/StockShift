//! sqlx repositories for user and role management. Crate-private: other
//! modules never reach identity's tables.

pub(crate) mod roles;
pub(crate) mod users;
