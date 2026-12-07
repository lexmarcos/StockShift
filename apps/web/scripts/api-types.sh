#!/usr/bin/env bash
# Generates src/types/openapi.ts from the API contract (apps/api/openapi.json).
#   scripts/api-types.sh          write the file (after the API's openapi.json changes)
#   scripts/api-types.sh --check  fail if the committed file is stale (part of `bun run check`)
# The generator lives in tools/api-types with its own TypeScript 5: openapi-typescript
# needs the TS 5 compiler API, which the app's TypeScript 7 doesn't have.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

command -v bun >/dev/null || export PATH="$HOME/.bun/bin:$PATH"

SPEC="$(cd ../api && pwd)/openapi.json"
TARGET="src/types/openapi.ts"

bun install --frozen-lockfile --cwd tools/api-types >/dev/null
# Formatted with the project's oxfmt config, so `bun run format` never rewrites it.
generated="$(bun run --cwd tools/api-types openapi-typescript "$SPEC" | bun x oxfmt --stdin-filepath="$TARGET")"

if [[ "${1:-}" != "--check" ]]; then
  printf '%s\n' "$generated" >"$TARGET"
  echo "wrote $TARGET from $SPEC"
  exit 0
fi

if ! diff -u "$TARGET" <(printf '%s\n' "$generated") >&2; then
  echo "$TARGET is stale: it doesn't match $SPEC. Run 'bun run api:types' and commit the result." >&2
  exit 1
fi
echo "ok   $TARGET matches $SPEC"
