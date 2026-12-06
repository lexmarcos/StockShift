#!/usr/bin/env bash
# Smoke test against the real running server (not the test harness):
# migrate, boot, call the routes, check headers and JSON logs, shut down.
# Usage: scripts/verify.sh            exits non-zero on the first failure.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"

LOG_FILE="$(mktemp -t stockshift-verify.XXXXXX.log)"
BASE_URL="http://${BIND_ADDR}"
SERVER_PID=""

stop_server() {
  [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null && wait "$SERVER_PID" 2>/dev/null || true
}
trap stop_server EXIT

fail() {
  echo "FAIL: $*" >&2
  echo "--- server log ($LOG_FILE) ---" >&2
  tail -n 30 "$LOG_FILE" >&2
  exit 1
}

expect_status() { # <path> <expected-status>
  local status
  status="$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL$1")"
  [[ "$status" == "$2" ]] || fail "GET $1 returned $status, expected $2"
  echo "ok   GET $1 -> $status"
}

cargo build -q -p stockshift-server
./target/debug/stockshift-server migrate
./target/debug/stockshift-server serve >"$LOG_FILE" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 50); do
  curl -sf "$BASE_URL/health/live" >/dev/null && break
  kill -0 "$SERVER_PID" 2>/dev/null || fail "server exited during startup"
  sleep 0.1
done

expect_status /health/live 200
expect_status /health/ready 200
expect_status /does-not-exist 404

curl -si "$BASE_URL/health/live" | grep -qi '^x-request-id: ' || fail "response has no x-request-id header"
echo "ok   x-request-id header present"

while IFS= read -r line; do
  jq -e . >/dev/null 2>&1 <<<"$line" || fail "log line is not JSON: $line"
done <"$LOG_FILE"
echo "ok   every log line is JSON ($(wc -l <"$LOG_FILE") lines)"

jq -e 'select(.span.request_id? and .fields.status?)' "$LOG_FILE" >/dev/null \
  || fail "no request log line carrying request_id and status"
echo "ok   request logs carry request_id and status"

rm -f "$LOG_FILE" # kept only on failure, for diagnosis
echo "verify: all checks passed"
