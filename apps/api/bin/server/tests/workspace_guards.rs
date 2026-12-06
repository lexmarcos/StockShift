//! Guards over the workspace manifests themselves (CLAUDE.md "Multi-tenancy").

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "integration test: a failed setup must fail the test"
)]

use serde_json::Value;

const TEST_ONLY_FEATURE: &str = "platform/test-support";

fn workspace_metadata() -> Value {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".to_owned());
    let manifest = concat!(env!("CARGO_MANIFEST_DIR"), "/../../Cargo.toml");
    let output = std::process::Command::new(cargo)
        .args([
            "metadata",
            "--no-deps",
            "--format-version",
            "1",
            "--manifest-path",
            manifest,
        ])
        .output()
        .expect("cargo metadata should run");
    assert!(output.status.success(), "cargo metadata failed: {output:?}");
    serde_json::from_slice(&output.stdout).unwrap()
}

/// `platform/test-support` lets code forge an `AuthContext` for any tenant,
/// so only `[dev-dependencies]` may turn it on.
fn offenders(metadata: &Value) -> Vec<String> {
    let packages = metadata["packages"].as_array().unwrap();
    packages.iter().flat_map(package_offenders).collect()
}

fn package_offenders(package: &Value) -> Vec<String> {
    let name = package["name"].as_str().unwrap_or("?");
    let mut found: Vec<String> = package["dependencies"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|dep| dep["name"] == "platform" && dep["kind"] != "dev")
        .filter(|dep| {
            dep["features"]
                .as_array()
                .is_some_and(|f| f.iter().any(|x| x == "test-support"))
        })
        .map(|_| format!("{name}: non-dev dependency on platform enables test-support"))
        .collect();
    let forwards = package["features"].as_object().into_iter().flatten();
    for (feature, enables) in forwards {
        if enables
            .as_array()
            .is_some_and(|list| list.iter().any(|x| x == TEST_ONLY_FEATURE))
        {
            found.push(format!(
                "{name}: feature `{feature}` forwards {TEST_ONLY_FEATURE}"
            ));
        }
    }
    found
}

#[test]
fn test_support_feature_is_only_enabled_by_dev_dependencies() {
    let found = offenders(&workspace_metadata());
    assert!(
        found.is_empty(),
        "{TEST_ONLY_FEATURE} leaked outside dev-dependencies: {found:#?}"
    );
}
