#!/usr/bin/env bash
# PreToolUse(Bash) hook: guards every `git commit` Claude runs.
#   1. Changes under apps/<app> -> apps/<app>/scripts/check.sh must pass, else the commit is blocked (exit 2).
#   2. Changes to verification guards (config, rules, existing tests) -> no prompt; the
#      paths are handed to Claude as context so it reports them to the user in its summary.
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

# Each app with changes must pass its own scripts/check.sh.
for app in api web; do
  grep -q "^apps/$app/" <<<"$changed_paths" || continue
  [[ -x "apps/$app/scripts/check.sh" ]] || fail "apps/$app/scripts/check.sh missing or not executable"
  if ! output="$("apps/$app/scripts/check.sh" 2>&1)"; then
    {
      echo "Commit blocked: apps/$app/scripts/check.sh failed. Fix the cause; never weaken a check to pass."
      echo "After 3 failed fix rounds, stop and ask the user (CLAUDE.md)."
      tail -n 60 <<<"$output"
    } >&2
    exit 2
  fi
done

# Config and rule files: any change. Existing test files: modify/delete/rename
# only (adding a new test is always welcome).
config_guards='^(\.claude/|apps/[^/]+/\.claude/|(.*/)?CLAUDE\.md$|apps/[^/]+/scripts/|apps/api/clippy\.toml$|apps/api/Cargo\.toml$|apps/web/lint/|apps/web/\.oxlintrc\.json$|apps/web/tsconfig[^/]*\.json$|apps/web/\.oxfmtrc\.json$)'
test_guards='^apps/api/(crates|bin)/.*/tests/|^apps/web/.*(\.test\.(ts|tsx|js)$|/__tests__/)'
touched_config="$(grep -E "$config_guards" <<<"$changed_paths")"
existing="$(grep -Ev '^(\?\?|A.) ' <<<"$changes")"
touched_tests="$([[ -n "$existing" ]] && paths "$existing" | grep -E "$test_guards")"

# package.json changes all the time (deps); only its "scripts" define checks.
touched_scripts=""
if grep -qx 'apps/web/package.json' <<<"$changed_paths"; then
  before="$(git show HEAD:apps/web/package.json 2>/dev/null | jq -S .scripts)"
  after="$(jq -S .scripts apps/web/package.json)" || fail "apps/web/package.json is not valid JSON"
  [[ "$before" == "$after" ]] || touched_scripts="apps/web/package.json (scripts)"
fi

guarded="$(printf '%s\n%s\n%s\n' "$touched_config" "$touched_tests" "$touched_scripts" | grep -v '^$' | sort -u)"

[[ -z "$guarded" ]] && exit 0
# No approval prompt (the user chose autonomy); Claude must list these in its report.
context="This commit changes verification guards; list them to the user in your summary and say why: $(tr '\n' ' ' <<<"$guarded")"
jq -n --arg context "$context" '{hookSpecificOutput: {hookEventName: "PreToolUse", additionalContext: $context}}'
