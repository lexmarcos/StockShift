#!/usr/bin/env bash
# SessionStart hook. Ghostty asks systemd-oomd to kill a whole tab (Claude
# included) when that tab alone stalls on memory for 20 s at 60%. Drop that
# per-tab rule for the tab this session runs in; the session-wide rule still
# covers it. Runtime only: gone when the tab closes. Also sets up the ceiling
# builds run under. Never blocks a session: without systemd there is nothing to do.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../../scripts/memory-cap.sh"
heavy_supported || exit 0
configure_heavy_slice

scope="$(sed -n 's/^0::.*\/\(app-ghostty-[^/]*\.scope\)$/\1/p' /proc/self/cgroup)"
[[ -z "$scope" ]] || systemctl --user set-property --runtime "$scope" ManagedOOMMemoryPressure=auto
exit 0
