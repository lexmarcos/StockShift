#!/usr/bin/env bash
# Runs on the VPS, in /opt/apps/stockshift-next, called by the deploy workflow
# over SSH after it copied compose.yaml, db-roles.sql, this script and
# .env.production (IMAGE_TAG names the commit to run).
#
#   remote-deploy.sh <registry-user> [--skip-migrate]   (registry token on stdin)
#
# --skip-migrate is for rollbacks: migrations are forward-only and an older
# binary refuses a database that has migrations it doesn't know.
#
# Touches only the stockshift-next project: never another stack, the proxy or
# images other than ghcr.io/lexmarcos/stockshift-next-*.
set -euo pipefail

cd "$(dirname "$0")"
registry_user="${1:?usage: remote-deploy.sh <registry-user> [--skip-migrate]}"
skip_migrate="${2:-}"
IFS= read -r registry_token || true

chmod 600 .env.production
compose() { docker compose --env-file .env.production "$@"; }

fail() {
  echo "::error::$*" >&2
  compose ps -a || true
  compose logs --tail=80 api web postgres || true
  exit 1
}

# Pull with a throwaway Docker config: the deploy user's own config (the old
# StockShift's registry login) is left alone, and the token dies with the job.
docker_config="$(mktemp -d)"
trap 'rm -rf "$docker_config"' EXIT
if [[ -n "$registry_token" ]]; then
  printf '%s' "$registry_token" |
    DOCKER_CONFIG="$docker_config" docker login ghcr.io -u "$registry_user" --password-stdin >/dev/null
fi
unset registry_token
DOCKER_CONFIG="$docker_config" compose --profile tools pull --quiet
rm -rf "$docker_config"

docker network inspect web >/dev/null 2>&1 || docker network create web >/dev/null

compose up -d --wait --wait-timeout 120 postgres || fail "postgres did not become healthy"

if [[ "$skip_migrate" == "--skip-migrate" ]]; then
  echo "Skipping migrations (rollback)."
else
  compose run --rm --no-deps migrate || fail "migration failed"
fi
compose run --rm --no-deps db-roles || fail "setting up the database roles failed"

compose up -d --remove-orphans --wait --wait-timeout 180 postgres api web ||
  fail "api or web did not become healthy"

# The same checks the containers run, then once more through the shared
# network's aliases, the way the proxy reaches them.
compose exec -T api curl -fsS --max-time 5 http://127.0.0.1:8081/health/ready >/dev/null ||
  fail "GET /health/ready failed"
compose exec -T web wget -q -O /dev/null http://127.0.0.1:8080/ ||
  fail "the web root failed"
compose exec -T api curl -fsS --max-time 5 -o /dev/null http://stockshift-next-api:8081/health/ready ||
  fail "stockshift-next-api is not reachable on the network web"
compose exec -T api curl -fsS --max-time 5 -o /dev/null http://stockshift-next-web:8080/ ||
  fail "stockshift-next-web is not reachable on the network web"

compose ps

# Keep the three newest images of each of ours (rollbacks), drop the rest.
# Never a global prune: other stacks live on this host.
for repo in ghcr.io/lexmarcos/stockshift-next-api ghcr.io/lexmarcos/stockshift-next-web; do
  docker image ls "$repo" --format '{{.Tag}}' | tail -n +4 | while read -r tag; do
    docker image rm "$repo:$tag" >/dev/null 2>&1 || true
  done
done

echo "Deployed $(grep '^IMAGE_TAG=' .env.production)"
