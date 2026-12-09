//! `sqlx::migrate!` embeds `migrations/` at compile time, but cargo only
//! re-runs the macro when a tracked file changes. Without this, adding a new
//! migration file leaves the old set inside the binary and `migrate` silently
//! skips it.
fn main() {
    println!("cargo:rerun-if-changed=../../migrations");
}
