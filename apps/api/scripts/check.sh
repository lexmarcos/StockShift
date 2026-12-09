#!/usr/bin/env bash
# Every check a commit must pass (CLAUDE.md "Before committing").
# Run by hand or by the Claude Code pre-commit hook in .claude/hooks/.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../../../scripts/memory-cap.sh"
cap_memory 5G 6G "$@"
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"

# Plain output when piped (e.g. to the commit hook), colors on a terminal.
color=auto
[[ -t 1 ]] || { color=never; export CARGO_TERM_COLOR=never; }

cargo fmt --all --check -- --color="$color"
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
