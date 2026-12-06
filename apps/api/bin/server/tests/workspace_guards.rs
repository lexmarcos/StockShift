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

/// True when the manifest has a `[lints]` table whose body sets `workspace = true`.
fn inherits_workspace_lints(manifest: &str) -> bool {
    let Some((_, after)) = manifest.split_once("\n[lints]") else {
        return false;
    };
    let table_body = after.split("\n[").next().unwrap_or_default();
    table_body
        .lines()
        .any(|line| line.replace(' ', "") == "workspace=true")
}

/// The deny lints (unwrap, panic, unsafe…) live in the root `[workspace.lints]`;
/// a member that drops `[lints] workspace = true` silently opts out of all of them.
#[test]
fn every_member_inherits_workspace_lints() {
    let metadata = workspace_metadata();
    let opted_out: Vec<String> = metadata["packages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|package| package["manifest_path"].as_str().unwrap().to_owned())
        .filter(|path| !inherits_workspace_lints(&std::fs::read_to_string(path).unwrap()))
        .collect();
    assert!(
        opted_out.is_empty(),
        "members without `[lints] workspace = true`: {opted_out:#?}"
    );
}

#[test]
fn lints_parser_rejects_a_missing_or_disabled_table() {
    assert!(inherits_workspace_lints(
        "[package]\nname = \"x\"\n\n[lints]\nworkspace = true\n"
    ));
    assert!(!inherits_workspace_lints("[package]\nname = \"x\"\n"));
    assert!(!inherits_workspace_lints(
        "[package]\n\n[lints]\n\n[dependencies]\nworkspace = true\n"
    ));
}
