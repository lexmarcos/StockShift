# shellcheck shell=sh
# Sourced (POSIX sh). Keeps heavy work (rustc, tests, vitest) from taking down
# the dev machine or the terminal Claude runs in. Everything heavy runs inside
# one systemd user slice, `stockshift-heavy.slice`:
#   - one memory ceiling shared by every build and test running at once, no swap;
#   - systemd-oomd watches the slice with a lower limit than the session (40%
#     vs 80% on the dev machine), so a stalled build is killed before the
#     session's own limit is reached. Reaching a ceiling makes the kernel
#     reclaim and stall before it kills: that pressure is what ended the
#     desktop and the terminal in December 2026, with 11 GB still free;
#   - a low CPU weight, so the desktop stays responsive.
# No MemoryHigh: it stalls by design.
#
#   . "$repo/scripts/memory-cap.sh"; cap_memory 6G "$@"   # a whole script
#   scripts/heavy-exec.sh <command...>                    # one command
#
# Outside a systemd user session (containers, other OSes) nothing is capped.

HEAVY_SLICE=stockshift-heavy.slice
HEAVY_MEMORY_MAX=6G
HEAVY_PRESSURE_LIMIT=40%

heavy_supported() {
  command -v systemd-run >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1
}

in_heavy_slice() {
  while IFS= read -r heavy_cgroup; do
    case "$heavy_cgroup" in */"$HEAVY_SLICE"/*) return 0 ;; esac
  done </proc/self/cgroup
  return 1
}

# Runtime settings: they live in /run until reboot and touch no file of the user's.
configure_heavy_slice() {
  systemctl --user set-property --runtime "$HEAVY_SLICE" \
    MemoryMax="$HEAVY_MEMORY_MAX" MemorySwapMax=0 CPUWeight=30 \
    ManagedOOMMemoryPressure=kill ManagedOOMMemoryPressureLimit="$HEAVY_PRESSURE_LIMIT" || {
    echo "memory-cap: cannot set the limits of $HEAVY_SLICE; refusing to run uncapped" >&2
    return 1
  }
}

heavy_slice_configured() {
  [ -f "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/systemd/user.control/$HEAVY_SLICE.d/50-ManagedOOMMemoryPressureLimit.conf" ]
}

# If the whole machine still runs out, the kernel takes the build first.
prefer_as_oom_victim() { echo 800 2>/dev/null >/proc/self/oom_score_adj || true; }

# Re-runs the calling script inside the slice, under its own ceiling.
cap_memory() { # <MemoryMax> <script args...>
  cap_max="$1"
  shift
  in_heavy_slice && return 0
  heavy_supported || return 0
  configure_heavy_slice || exit 1
  prefer_as_oom_victim
  exec systemd-run --user --scope --quiet --collect --slice="$HEAVY_SLICE" \
    -p MemoryMax="$cap_max" -p MemorySwapMax=0 -- "$0" "$@"
}
