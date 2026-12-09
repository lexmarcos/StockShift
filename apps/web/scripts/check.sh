#!/usr/bin/env bash
# Every check a web commit must pass (CLAUDE.md "Checks"): typecheck, lint,
# format, tests, build. Run by hand or by the Claude Code commit hook.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../../../scripts/memory-cap.sh"
cap_memory 3G 4G "$@"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Hooks run in a non-interactive shell where ~/.bashrc (and bun's PATH) isn't loaded.
command -v bun >/dev/null || export PATH="$HOME/.bun/bin:$PATH"
command -v bun >/dev/null || { echo "bun not found (install: https://bun.sh)" >&2; exit 1; }

bun install --frozen-lockfile >/dev/null
bun run check
