# Shared by check.sh and verify.sh: load .env and make sure Postgres is up.
# Sourced, not executed.

API_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$API_DIR"

if [[ ! -f .env ]]; then
  cp .env.example .env
fi
set -a
# shellcheck disable=SC1091
. ./.env
set +a

docker compose -p stockshift up -d --wait postgres >/dev/null 2>&1 || {
  echo "postgres did not become healthy: run 'docker compose -p stockshift up -d --wait postgres' to see why" >&2
  exit 1
}
