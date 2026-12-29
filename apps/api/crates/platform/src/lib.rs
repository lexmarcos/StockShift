//! Cross-cutting infrastructure every module builds on: tenant-scoped
//! transactions, auth context, HTTP error mapping and telemetry.

pub mod auth;
pub mod client_ip;
pub mod cursor;
pub mod db;
pub mod http;
pub mod secret;
pub mod telemetry;
pub mod upload;
