//! Rules over the source that clippy can't express. `axum::extract::Path`
//! can't go in clippy.toml's `disallowed-types`: `platform::http::Path` wraps
//! it, and `#[allow]` in `src` is off limits.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use std::path::{Path, PathBuf};

/// The one file allowed to name axum's path extractor: the wrapper itself.
const PATH_WRAPPER: &str = "crates/platform/src/http.rs";

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn rust_sources(dir: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() && path.file_name().is_some_and(|name| name != "target") {
            rust_sources(&path, found);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            found.push(path);
        }
    }
}

/// True when any `…extract::…` path or use-list (up to its `;`, so
/// multi-line `use` blocks count) names `Path` as a whole word.
fn names_axum_path(text: &str) -> bool {
    text.match_indices("extract::").any(|(start, _)| {
        let rest = text.get(start..).unwrap_or_default();
        let segment = rest.split(';').next().unwrap_or_default();
        segment
            .split(|c: char| !c.is_alphanumeric() && c != '_')
            .any(|word| word == "Path")
    })
}

#[test]
fn the_path_detector_sees_every_spelling() {
    assert!(names_axum_path("use axum::extract::Path;"));
    assert!(names_axum_path(
        "use axum::extract::{\n    FromRef,\n    Path as P,\n};"
    ));
    assert!(names_axum_path("fn f(p: axum::extract::Path<Uuid>) {}"));
    assert!(!names_axum_path(
        "use axum::extract::{FromRef, State};\nuse platform::http::Path;"
    ));
}

/// Handlers take path parameters through `platform::http::Path`, so a bad
/// id is a problem+json 422, never axum's plain-text 400.
#[test]
fn only_the_platform_wrapper_uses_axums_path_extractor() {
    let root = workspace_root();
    let mut sources = Vec::new();
    for top in ["crates", "bin"] {
        rust_sources(&root.join(top), &mut sources);
    }
    let offenders: Vec<String> = sources
        .iter()
        .filter(|file| file.components().any(|part| part.as_os_str() == "src"))
        .filter(|file| !file.ends_with(PATH_WRAPPER))
        .filter(|file| names_axum_path(&std::fs::read_to_string(file).unwrap()))
        .map(|file| file.display().to_string())
        .collect();

    assert!(sources.len() > 20, "found only {} sources", sources.len());
    assert!(
        offenders.is_empty(),
        "use platform::http::Path, not axum::extract::Path: {offenders:?}"
    );
}
