//! Cross-cutting infrastructure every module builds on: tenant-scoped
//! transactions, auth context, HTTP error mapping and telemetry.

pub mod auth;
pub mod db;
pub mod http;
pub mod telemetry;
