#!/usr/bin/env bash
# Proves the memory guards hold on this machine: what cargo runs lands in the
# capped slice, the slice has its limits, and going over the ceiling kills only
# the command. The commit hook runs it when scripts/, .cargo/ or .claude/ change.
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$root/scripts/memory-cap.sh"
heavy_supported || { echo "skip: no systemd user session"; exit 0; }
in_heavy_slice && { echo "FAIL: run this outside $HEAVY_SLICE" >&2; exit 1; }
failed=0
check() { # <description> <command...>
  local what="$1"
  shift
  if "$@"; then echo "ok   $what"; else echo "FAIL $what" >&2; failed=1; fi
}
property() { systemctl --user show "$HEAVY_SLICE" -p "$1" --value; }
configure_heavy_slice || exit 1

placed() { "$root/scripts/heavy-exec.sh" cat /proc/self/cgroup | grep -q "/$HEAVY_SLICE/"; }
check "heavy-exec.sh runs the command inside $HEAVY_SLICE" placed

passes_status() { "$root/scripts/heavy-exec.sh" sh -c 'exit 7'; [[ $? -eq 7 ]]; }
check "heavy-exec.sh returns the command's exit status" passes_status

check "the slice has a 6G ceiling" test "$(property MemoryMax)" = $((6 * 1024 ** 3))
check "the slice has no swap" test "$(property MemorySwapMax)" = 0
check "systemd-oomd watches the slice" test "$(property ManagedOOMMemoryPressure)" = kill

# A throwaway crate inside the repo's config: cargo must wrap rustc, the test
# binary and the program, and keep doing it with no help from check.sh.
mkdir -p "$root/apps/api/target"
crate="$(mktemp -d "$root/apps/api/target/memory-cap-test.XXXXXX")" || exit 1
trap 'rm -rf "$crate"' EXIT
mkdir "$crate/src"
printf '[package]\nname = "memory-cap-probe"\nversion = "0.0.0"\nedition = "2024"\n[workspace]\n' >"$crate/Cargo.toml"
cat >"$crate/build.rs" <<'RS'
fn main() {}
RS
cat >"$crate/src/main.rs" <<'RS'
fn cgroup() -> String { std::fs::read_to_string("/proc/self/cgroup").unwrap() }
fn main() { print!("{}", cgroup()); }
#[test]
fn capped() { assert!(cgroup().contains("/stockshift-heavy.slice/"), "{}", cgroup()); }
RS
cargo_here() { (cd "$crate" && CARGO_TARGET_DIR="$crate/target" cargo "$@" 2>&1); }
wraps_rustc() { cargo_here build -v | grep -q 'Running `.*/scripts/heavy-exec.sh .*rustc .*memory_cap_probe'; }
check "a bare cargo build runs rustc through heavy-exec.sh" wraps_rustc
check "a bare cargo test runs its test binary inside the slice" cargo_here test -q
runs_capped() { cargo_here run -q | grep -q "/$HEAVY_SLICE/"; }
check "a bare cargo run runs the program inside the slice" runs_capped

# 200 MB in a 64 MB scope: killed, while this script lives on.
over_limit() {
  systemd-run --user --scope --quiet --collect --slice="$HEAVY_SLICE" -p MemoryMax=64M -p MemorySwapMax=0 \
    -- sh -c 'head -c 200000000 /dev/zero | tail -c 200000000 >/dev/null' 2>/dev/null
}
check "going over a ceiling kills the command, not the caller" eval '! over_limit'

# A stand-in Ghostty tab, with the rule Ghostty sets: the SessionStart hook run
# inside it must drop that rule.
tab="app-ghostty-surface-transient-$$0000.scope"
unprotected_tab() {
  [[ "$(systemd-run --user --scope --quiet --collect --unit="$tab" -p ManagedOOMMemoryPressure=kill -- sh -c '
    show() { systemctl --user show "$2" -p ManagedOOMMemoryPressure --value; }
    show _ "$2"; "$1"; show _ "$2"' _ "$root/.claude/hooks/protect-terminal.sh" "$tab" | tr '\n' ' ')" == "kill auto " ]]
}
check "the SessionStart hook drops Ghostty's kill rule for its own tab" unprotected_tab

exit "$failed"
