#!/usr/bin/env bash
# Sourced by the apps' check/verify scripts: re-runs the calling script inside
# a systemd user scope with a memory ceiling and no swap, so a heavy build or
# test run is killed on its own instead of pushing the 15 GB dev machine into
# swap, where systemd-oomd ended the whole desktop session — twice on
# 2026-12-09 (parallel Rust links, then 12 jsdom workers plus three agents).
#
#   . "$repo/scripts/memory-cap.sh"; cap_memory 5G 6G "$@"
#
# No-op when already capped (nested scripts) or when no systemd user manager
# is reachable (containers, other OSes).
cap_memory() { # <MemoryHigh> <MemoryMax> <script args...>
  local high="$1" max="$2"
  shift 2
  [[ -n "${STOCKSHIFT_MEMORY_CAPPED:-}" ]] && return 0
  command -v systemd-run >/dev/null || return 0
  systemctl --user show-environment >/dev/null 2>&1 || return 0
  export STOCKSHIFT_MEMORY_CAPPED="$max"
  exec systemd-run --user --scope --quiet \
    -p MemoryHigh="$high" -p MemoryMax="$max" -p MemorySwapMax=0 \
    -- "$0" "$@"
}
