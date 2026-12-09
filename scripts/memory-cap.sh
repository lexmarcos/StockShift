#!/usr/bin/env bash
# Sourced by the apps' check/verify scripts: re-runs the calling script inside
# a systemd user scope with a hard memory ceiling and no swap, so a heavy build
# or test run is killed on its own instead of pushing the 15 GB dev machine
# into swap, where systemd-oomd ended the whole desktop session (three times on
# 2026-12-09). Hard ceiling only: a MemoryHigh soft limit throttles the scope
# by constant reclaim, which counts as memory pressure for the whole session,
# and oomd then killed the desktop instead of the build.
#
#   . "$repo/scripts/memory-cap.sh"; cap_memory 6G "$@"
#
# No-op when already capped (nested scripts) or when no systemd user manager
# is reachable (containers, other OSes).
cap_memory() { # <MemoryMax> <script args...>
  local max="$1"
  shift
  [[ -n "${STOCKSHIFT_MEMORY_CAPPED:-}" ]] && return 0
  command -v systemd-run >/dev/null || return 0
  systemctl --user show-environment >/dev/null 2>&1 || return 0
  export STOCKSHIFT_MEMORY_CAPPED="$max"
  exec systemd-run --user --scope --quiet \
    -p MemoryMax="$max" -p MemorySwapMax=0 \
    -- "$0" "$@"
}
