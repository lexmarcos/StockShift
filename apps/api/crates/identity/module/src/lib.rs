//! Identity: signup, login, logout, "who am I", password change, and the
//! management of a company's users and roles.

mod app;
pub mod http;
mod infra;

pub use app::{
    ATTEMPT_RETENTION, IdentityDeps, LOGIN_WINDOW, MAX_FAILURES_PER_EMAIL, MAX_FAILURES_PER_IP,
    MAX_SIGNUPS_PER_IP, SIGNUP_WINDOW, prune_attempts,
};
