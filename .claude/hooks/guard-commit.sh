#!/usr/bin/env bash
# PreToolUse(Bash) hook: guards every `git commit` Claude runs.
#   1. Changes under apps/api  -> apps/api/scripts/check.sh must pass, else the commit is blocked (exit 2).
#   2. Changes to verification guards -> the user must approve (permissionDecision "ask"):
#      a change must not be able to weaken the checks that judge it.
set -uo pipefail

command="$(jq -r '.tool_input.command // empty')" || {
  echo "guard-commit hook: cannot parse hook input with jq (installed?); refusing to run unguarded" >&2
  exit 2
}
# Loose on purpose: a false positive only costs a check run; a miss skips the guard.
grep -Eq 'git[^;&|]*[[:space:]]commit([[:space:]]|$)' <<<"$command" || exit 0

# Fail closed: from here on, any internal error blocks the commit (exit 2).
fail() { echo "Commit blocked: guard-commit hook error: $*" >&2; exit 2; }

cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}" || fail "cannot cd to project root"

# The command may stage files itself (`git add -A && git commit`), so inspect
# the whole working tree, not just the index.
changes="$(git status --porcelain=v1 --untracked-files=all)" || fail "git status failed"
[[ -z "$changes" ]] && exit 0

paths() { sed -E 's/^.. //; s/^.* -> //' <<<"$1"; }

# No `producer | grep -q` anywhere: grep -q exits early, the producer gets
# SIGPIPE and pipefail turns a match into "no match" on big change lists.
changed_paths="$(paths "$changes")"
if grep -q '^apps/api/' <<<"$changed_paths"; then
  if ! output="$(apps/api/scripts/check.sh 2>&1)"; then
    {
      echo "Commit blocked: apps/api/scripts/check.sh failed. Fix the cause; never weaken a check to pass."
      echo "After 3 failed fix rounds, stop and ask the user (CLAUDE.md)."
      tail -n 60 <<<"$output"
    } >&2
    exit 2
  fi
fi

# Config and rule files: any change. Existing test files: modify/delete/rename
# only (adding a new test is always welcome).
config_guards='^(\.claude/|apps/[^/]+/\.claude/|apps/api/scripts/|apps/api/clippy\.toml$|apps/api/Cargo\.toml$|(.*/)?CLAUDE\.md$)'
test_guards='^apps/api/(crates|bin)/.*/tests/'
touched_config="$(grep -E "$config_guards" <<<"$changed_paths")"
existing="$(grep -Ev '^(\?\?|A.) ' <<<"$changes")"
touched_tests="$([[ -n "$existing" ]] && paths "$existing" | grep -E "$test_guards")"
guarded="$(printf '%s\n%s\n' "$touched_config" "$touched_tests" | grep -v '^$' | sort -u)"

[[ -z "$guarded" ]] && exit 0
reason="Checks passed, but this commit changes verification guards — approve only after reviewing them: $(tr '\n' ' ' <<<"$guarded")"
jq -n --arg reason "$reason" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: $reason}}'
