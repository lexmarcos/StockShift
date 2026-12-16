#!/usr/bin/env bash
# PreToolUse(Bash) hook: guards every `git commit` Claude runs.
#   1. Changes under apps/<app> -> apps/<app>/scripts/check.sh must pass, else the commit is blocked (exit 2).
#   2. Changes to verification guards (config, rules, existing tests) -> no prompt; the
#      paths are handed to Claude as context so it reports them to the user in its summary.
set -uo pipefail

input="$(cat)"
command="$(jq -r '.tool_input.command // empty' <<<"$input")" || {
  echo "guard-commit hook: cannot parse hook input with jq (installed?); refusing to run unguarded" >&2
  exit 2
}
# Loose on purpose: a false positive only costs a check run; a miss skips the guard.
grep -Eq 'git[^;&|]*[[:space:]]commit([[:space:]]|$)' <<<"$command" || exit 0

# Fail closed: from here on, any internal error blocks the commit (exit 2).
fail() { echo "Commit blocked: guard-commit hook error: $*" >&2; exit 2; }

# Judge the tree the commit runs in: a git worktree (parallel agents) is a
# different checkout from CLAUDE_PROJECT_DIR.
shell_cwd="$(jq -r '.cwd // empty' <<<"$input")"
root="$(git -C "${shell_cwd:-${CLAUDE_PROJECT_DIR:-.}}" rev-parse --show-toplevel 2>/dev/null)" \
  || fail "cannot find the git checkout of ${shell_cwd:-$CLAUDE_PROJECT_DIR}"
cd "$root" || fail "cannot cd to $root"

# The command may stage files itself (`git add -A && git commit`), so inspect
# the whole working tree, not just the index.
changes="$(git status --porcelain=v1 --untracked-files=all)" || fail "git status failed"
[[ -z "$changes" ]] && exit 0

paths() { sed -E 's/^.. //; s/^.* -> //' <<<"$1"; }

# No `producer | grep -q` anywhere: grep -q exits early, the producer gets
# SIGPIPE and pipefail turns a match into "no match" on big change lists.
changed_paths="$(paths "$changes")"

# Heavy runs (check.sh, verify.sh, cargo, vitest) of parallel agents share one
# lock so only one runs at a time: two at once ran the PC out of memory
# (2026-12-09) and collided on a sqlx test database. The hook's own check waits
# for it too. Agents take it with `flock <lock> <command>`; never call this
# hook's check from inside a command that already holds it (it would wait forever).
heavy_lock="/tmp/claude-$(id -u)/stockshift-heavy.lock"
lock_wait_seconds=1200
mkdir -p "$(dirname "$heavy_lock")" || fail "cannot create $(dirname "$heavy_lock")"
command -v flock >/dev/null || fail "flock not found (util-linux)"

# The memory guards protect the session this hook runs in: prove they hold.
if grep -Eq '^(scripts/|(.*/)?\.cargo/|\.claude/)' <<<"$changed_paths"; then
  output="$(flock -E 75 -w "$lock_wait_seconds" "$heavy_lock" scripts/memory-cap-test.sh 2>&1)" || {
    printf 'Commit blocked: scripts/memory-cap-test.sh failed (or waited too long for %s).\n%s\n' "$heavy_lock" "$output" >&2
    exit 2
  }
fi

# Each app with changes must pass its own scripts/check.sh.
for app in api web; do
  grep -q "^apps/$app/" <<<"$changed_paths" || continue
  [[ -x "apps/$app/scripts/check.sh" ]] || fail "apps/$app/scripts/check.sh missing or not executable"
  # 75 (EX_TEMPFAIL) = the lock wait ran out; check.sh never exits 75 itself.
  output="$(flock -E 75 -w "$lock_wait_seconds" "$heavy_lock" "apps/$app/scripts/check.sh" 2>&1)"
  status=$?
  if [[ $status -eq 75 ]]; then
    echo "Commit blocked: another heavy run held $heavy_lock for over ${lock_wait_seconds}s; retry the commit when it ends." >&2
    exit 2
  fi
  if [[ $status -ne 0 ]]; then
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
config_guards='^(scripts/|\.claude/|apps/[^/]+/\.claude/|(.*/)?CLAUDE\.md$|(.*/)?\.cargo/|apps/[^/]+/scripts/|apps/api/clippy\.toml$|apps/api/Cargo\.toml$|apps/web/lint/|apps/web/\.oxlintrc\.json$|apps/web/tsconfig[^/]*\.json$|apps/web/\.oxfmtrc\.json$|apps/web/build/|apps/web/vite\.config\.ts$|(.*/)?build\.rs$)'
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
