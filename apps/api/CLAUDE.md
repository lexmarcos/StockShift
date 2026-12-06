# stockshift-api

Rust backend of the StockShift monorepo: multi-tenant inventory with warehouses, transfers, batches with expiry, sales and payments. axum + tokio, sqlx + PostgreSQL, utoipa.

**Greenfield.** Never read, search or reference the old Spring backend (`../stockshift-backend` or any copy of it) — not for structure, schema, endpoints, names or business rules. Design from the rules in this file and the user's requirements; if something is unclear, ask.

## Architecture

Modular monolith in a Cargo workspace. **Every invariant has a mechanical guard — the compiler, PostgreSQL, or a test.** Never rely on "remember to…". A change that adds a rule adds its guard in the same change.

```
apps/api/
  Cargo.toml                 # workspace root + shared [workspace.lints]
  openapi.json               # generated contract, committed
  migrations/                # sqlx migrations, forward-only
  bin/server/                # composition root: config, AppState, router, workers
  crates/
    kernel/                  # ids, Quantity, Money, Clock, base errors — no I/O deps
    platform/                # TenantTx (RLS), auth (JWT, Authorized<P>), AppError → HTTP, outbox, telemetry
    identity/  {domain,module}   # tenants, users, roles, permissions, login
    catalog/   {domain,module}   # products, categories, brands, barcodes, prices
    inventory/ {domain,module}   # warehouses, batches, balances, ledger, adjustments, counts
    transfers/ {domain,module}   # warehouse-to-warehouse transfers
    sales/     {domain,module}   # sales, items, cancellation
    payments/  {domain,module}   # payment gateway port, webhooks
```

Each business module is two crates:

```
crates/inventory/
  domain/          # crate inventory-domain: types + pure rules. No sqlx/axum/tokio in its Cargo.toml
  module/          # crate inventory
    src/
      lib.rs       # the ONLY public surface: use cases + types other modules may use
      app/         # use cases; receive TenantTx + permission proofs
      infra/       # sqlx repositories, pub(crate)
      http/        # axum routes + DTOs (utoipa schemas)
```

### Dependency graph

Each line is a `[dependencies]` entry. Cycles don't compile. A new edge needs a stated reason.

- `platform` → `kernel`
- `identity`, `catalog` → `platform`
- `inventory` → `catalog`
- `transfers` → `inventory`
- `sales` → `inventory`, `catalog`
- `payments` → `sales`
- `bin/server` → all modules (only place that knows every module)

Modules talk only through another crate's `lib.rs` — never through its tables or `infra`.

### Multi-tenancy

- Every tenant table has `tenant_id`, a RLS policy on `current_setting('app.tenant_id')`, and `FORCE ROW LEVEL SECURITY`.
- The app connects with a role without `BYPASSRLS`; only migrations use the owner role.
- Modules never see `PgPool`, only `platform::db::Database`. The only way to get a transaction is `TenantTx::begin(&db, &auth)`, which runs `SET LOCAL ROLE stockshift_app` (NOBYPASSRLS, so RLS applies even to a superuser login) and sets `app.tenant_id` locally.
- `AuthContext` is built only by the auth layer. `AuthContext::for_tests` sits behind the `platform/test-support` feature — enable it in `[dev-dependencies]` only.
- Foreign keys are composite with `tenant_id` (`(tenant_id, product_id)`), so a cross-tenant reference can't exist even outside RLS.
- A test fails if any table lacks RLS enabled + forced (only `_sqlx_migrations` is exempt).

### Stock model

- Stock is counted in whole units (`Quantity`, integer > 0). Net content per unit (perfume 50 ml, soap box 300 g) is a catalog attribute, never used in stock math. Each size is its own product/SKU.
- All stock lives in a batch. Products without expiry use a batch with `expires_at = NULL`. Balance key: `(tenant_id, warehouse_id, batch_id)`.
- Only `inventory` writes stock. Other modules call `inventory::apply_movement(&mut tx, …)` inside their own transaction, so a sale/transfer and its stock change commit atomically.
- Ledger is append-only (`REVOKE UPDATE, DELETE` from the app role). Balances change in the same transaction with `CHECK (quantity >= 0)` — Postgres serializes concurrent decrements and rejects overselling.
- Stock in transit is a ledger location, so `sum(ledger) == balance` always holds across transfers.
- Outbound picks batches FEFO. Expired batches leave only through a write-off adjustment (rule in `inventory-domain`).
- Every movement carries an idempotency key: `UNIQUE (tenant_id, idempotency_key)`.

### Domain types

- Parse, don't validate: `Quantity`, `Sku`, `Money` (cents, `i64`) and ids are newtypes with a single validating constructor. DTO → domain via `TryFrom`.
- Status changes are enum methods that consume `self` and return the next state; the DB column has a matching `CHECK`.

### HTTP, auth, errors

- Handlers take `Authorized<P>` (`P` = permission marker type). Use cases require that proof as a parameter, so an unchecked call doesn't compile. Warehouse-scoped permissions carry the warehouse in the proof.
- Public routes live in one explicit list; a test asserts every other route rejects anonymous requests.
- Each module has its own `thiserror` enum; `From<ModuleError> for AppError` maps it with an exhaustive `match`. Error bodies use `application/problem+json`.
- Payment webhooks: signature verified, idempotent by `UNIQUE (provider, event_id)`.
- Side effects (audit, webhooks out, notifications) go through an outbox row written in the same transaction.

### Contract with the web app

utoipa generates `openapi.json`; the web app generates its TS types from it. A test fails if the committed `openapi.json` differs from the code. Register every route through `OpenApiRouter` in `bin/server/src/app.rs`, so no route exists outside the contract.

## Commands

```
cp .env.example .env && set -a && . ./.env && set +a
docker compose -p stockshift up -d postgres      # Postgres on 127.0.0.1:55432
cargo run -p stockshift-server -- migrate        # apply migrations/
cargo run -p stockshift-server                   # serve on BIND_ADDR
cargo run -p stockshift-server -- openapi > openapi.json   # after any route/DTO change
```

## Before committing

No CI yet — everything runs locally. Commit only when this passes:

```
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```

## Code style

- Functions: 4-20 lines. Split if longer.
- Files: under 500 lines. Split by responsibility.
- SRP: one thing per function, one responsibility per module.
- Specific names — prefer names with <5 grep hits in the codebase.
- Explicit types on every public item. No stringly-typed values — use newtypes and enums.
- No `unwrap`/`expect`/`panic!`/`todo!`/indexing outside tests (clippy denies). No `unsafe` (forbidden).
- Zero duplication. Extract shared logic.
- Early returns (`?`, `let … else`) over nested ifs (max 2 levels).
- Error messages must include the offending value and expected shape.

## Comments

- Write WHY, not WHAT.
- Keep existing comments — they carry intent.
- Docstrings on public functions: intent + one usage example.
- Reference issue numbers / commit SHAs when a line exists because of a specific bug or upstream constraint.

## Tests

- Run with: `cargo test --workspace` (needs `DATABASE_URL` from `.env` and the compose Postgres running; `sqlx::test` creates one database per test).
- A guard test must fail when its guard is removed — check it once by disabling the guard.
- Every new function gets a test. Bug fixes get a regression test.
- Database: real Postgres per test (`#[sqlx::test]`). Never fake the database — RLS, constraints and privileges are part of the behavior.
- External I/O (payment gateway, storage, clock): named fake structs implementing the port trait, not inline stubs.
- Every invariant above has a test that tries to break it (cross-tenant read, negative stock, concurrent sales, duplicate webhook, expired batch sale).
- Tests must be F.I.R.S.T.

## Dependencies

- Inject via `AppState` / parameters. No global statics (`static`, `OnceLock`, `lazy_static`) for services or config.
- Wrap third-party libs behind a thin interface owned by this project (port trait in the module, adapter in `infra`).

## Formatting

- `cargo fmt` and `cargo clippy --workspace --all-targets -- -D warnings`. Don't discuss style.

## Logging

- `tracing` with structured JSON for debugging / observability; every request span carries `request_id` and `tenant_id`.
- Never log secrets, tokens or payment data.
- Plain text only for CLI output.
