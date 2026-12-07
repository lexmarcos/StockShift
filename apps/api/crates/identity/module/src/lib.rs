//! Identity: signup, login, logout, "who am I" and password change. Users, roles and
//! permissions management arrive in slice 2.

mod app;
pub mod http;

pub use app::{
    ATTEMPT_RETENTION, IdentityDeps, LOGIN_WINDOW, MAX_FAILURES_PER_EMAIL, MAX_FAILURES_PER_IP,
    MAX_SIGNUPS_PER_IP, SIGNUP_WINDOW, prune_attempts,
};
