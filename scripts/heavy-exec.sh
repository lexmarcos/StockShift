#!/bin/sh
# Runs one command inside the shared memory ceiling (scripts/memory-cap.sh).
# Cargo calls it for every rustc and every test binary (.cargo/config.toml), so
# a bare `cargo test` is capped too. By hand: scripts/heavy-exec.sh bunx vitest run
. "${0%/*}/memory-cap.sh"

if ! in_heavy_slice && heavy_supported; then
  heavy_slice_configured || configure_heavy_slice || exit 1
  prefer_as_oom_victim
  exec systemd-run --user --scope --quiet --collect --slice="$HEAVY_SLICE" -- "$@"
fi
exec "$@"
