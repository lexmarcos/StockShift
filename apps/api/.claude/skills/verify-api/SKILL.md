---
name: verify-api
description: Run the StockShift API for real (Postgres, migrations, server, HTTP calls, JSON logs) to prove a change works beyond the test suite. Use before committing any change in apps/api that affects runtime behavior — routes, middleware, config, migrations, error mapping — and whenever asked to verify, smoke-test or "run" the API.
---

# verify-api

Tests prove the code; this proves the running system. Both are required before committing a runtime change.

## Steps

1. Run the smoke harness from anywhere in the repo:

   ```
   apps/api/scripts/verify.sh
   ```

   It starts Postgres (compose, waits for healthy), migrates, boots the server on `BIND_ADDR`, checks `/health/live`, `/health/ready`, a 404, the `x-request-id` header and that every log line is JSON with `request_id` + `status`, then shuts the server down. Exit 0 = pass.

2. Exercise the change itself, not only the smoke routes. Boot the server the same way and `curl` the endpoint you touched with:
   - one valid request (expect the documented status + body shape),
   - one invalid request (expect `application/problem+json` with the offending value in `detail`),
   - for tenant data: a request as another tenant (expect it not to see the data).

3. A new route or behavior that should stay working gets a permanent line in `scripts/verify.sh` (`expect_status <path> <status>`) and an HTTP test in `bin/server/tests/http_api.rs`.

## When it fails

- The script prints the failing check and the last 30 log lines; the full log path is in the output.
- Fix the cause, never the check. After 3 failed fix rounds, stop and ask the user.
