# stockshift-api

Rust backend of the StockShift monorepo: multi-tenant inventory with stores, transfers, lots with expiry, one row per physical unit, sales and payments. axum + tokio, sqlx + PostgreSQL, utoipa.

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
    platform/                # TenantTx (RLS), auth (Postgres sessions, Authorized<P>), AppError → HTTP, outbox, telemetry
    identity/  {domain,module}   # tenants, users, roles, permissions, login
    catalog/   {domain,module}   # products, categories, brands, barcodes, prices
    inventory/ {domain,module}   # stores, store prices, lots, units, entries, write-offs, movements, transfers, counts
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
- `inventory` → `catalog` (variant names, default prices, search, a product's variants: `catalog::variant_facts` / `search_variant_ids` / `product_variants`, inside the caller's `TenantTx`)
- `inventory-domain` → `catalog-domain` (store names, lot codes and notes follow the catalog's text rule: `FreeText` mirrors `catalog_text_ok`)
- `sales` → `inventory` (selling and returning units, lots of sale lines: `inventory::lock_units_for_sale` / `unit_for_sale` / `return_sold_units` / `lots`, inside the caller's `TenantTx`), `inventory-domain` (the `UnitCode`s those take), `catalog` (variant names, cover photos: `catalog::variant_facts` / `cover_photos`), `catalog-domain` (`SearchText` for the customer search)
- `sales-domain` → `catalog-domain` (customer names and notes follow `catalog_text_ok`: `FreeText`)
- `payments` → `sales`
- `bin/server` → all modules (only place that knows every module)

Transfers live in `inventory`, not in a crate of their own: their state is unit state (the unit guard, `units.transfer_id`, lines copied from units), so a separate crate would have to read inventory's tables or get a wide unit API.

Modules talk only through another crate's `lib.rs` — never through its tables or `infra`. Exception: display names/emails are read from `users` (the app role's column grant), as catalog's price history does; identity exposes no lookup. Database-level composite FKs and calls to another module's SQL functions (`identity_assert_outranks`, `catalog_text_ok`) are fine.

### Multi-tenancy

- Every tenant table has `tenant_id`, a RLS policy on `current_setting('app.tenant_id')`, and `FORCE ROW LEVEL SECURITY`.
- The app connects with a role without `BYPASSRLS`; only migrations use the owner role.
- Modules never see `PgPool`, only `platform::db::Database`. The only way to get a transaction is `TenantTx::begin(&db, &auth)`, which runs `SET LOCAL ROLE stockshift_app` (NOBYPASSRLS, so RLS applies even to a superuser login) and sets `app.tenant_id` and `app.user_id` (the acting user, read by the identity triggers) locally.
- `AuthContext` is built only by the auth layer. `AuthContext::for_tests` sits behind the `platform/test-support` feature — enable it in `[dev-dependencies]` only.
- **Housekeeping without a tenant**: `platform::db::NoTenantTx` (app role, no `app.tenant_id`) for the pruning task's calls to definer functions; it sees no company's rows (test-checked).
- **Pre-tenant door.** Signup, login and session resolution run before the tenant is known, so they can't use `TenantTx`. They call `auth_*` SECURITY DEFINER functions (migrations 0002, 0004, 0005, 0007) owned by `stockshift_auth` (NOLOGIN + BYPASSRLS — the only role that bypasses RLS). The app role has EXECUTE on them and no direct access to `users.password_hash`, `sessions`, `login_attempts` or `signup_attempts`; it reads the other `users` columns of its own tenant (column-level grant, migration 0003, test-checked). Since 0006 it also manages its own company's users and roles through column-level grants under RLS (not definer functions, which would bypass RLS): `password_hash` is write-only, `email`, `tenant_id`, `roles.system_key` and `sessions` stay out of reach. Every SECURITY DEFINER function must be owned by `stockshift_auth`, pin `search_path`, and revoke EXECUTE from PUBLIC — `security_definer_violations()` is asserted empty by a test.
- **Tests that touch RLS or privileges run as the app role** (`SET LOCAL ROLE stockshift_app`). The compose login is a superuser and bypasses both, so a test run as it proves nothing.

### Authentication

- Sessions live in Postgres: random 256-bit token in an HttpOnly cookie; only its SHA-256 is stored. Logout, role changes and disabling a user take effect on the next request. Sessions die after 30 days, or 7 days idle.
- One user belongs to one company; email is unique system-wide and stored normalized (lowercase, trimmed — enforced by a CHECK).
- `password_hash` only accepts argon2id hashes (CHECK on the `$argon2id$` prefix), so plaintext can't be stored by mistake.
- Primitives live in `platform::auth`:
  - `Password` (10–128 chars) and `PasswordHash` never print their content (`Debug` = `[REDACTED]`, no `Display`/`Serialize`). Error messages carry lengths, never secrets — the one exception to "include the offending value".
  - `PasswordHasher` (inject via `AppState`) runs argon2id at `HashCost::PRODUCTION` (OWASP minimum) on the blocking pool, one slot per CPU; a caller that can't get a slot in 5 s gets `PasswordError::Busy` (→ 503). The slot moves into the blocking task, so a cancelled request (client hung up) keeps it until argon2 finishes (test-checked). `verify(password, None)` for an unknown email still hashes against a decoy, so timing doesn't reveal which emails exist.
  - `SessionToken`: 32 bytes from the OS RNG, 43-char base64url in the cookie, strict canonical parsing; `hash()` = SHA-256, the only form that reaches the DB.
  - Tests use `HashCost::FAST_FOR_TESTS` (behind `test-support`). `argon2` is built with `opt-level = 3` in dev so debug servers stay usable.
- Permissions are a closed catalog (`permissions` table = Rust enum, test-checked). Roles are per company: four defaults (`owner`, `manager`, `stock_operator`, `seller`) plus custom ones. `owner` implicitly holds every permission, so new permissions need no backfill.
- Permissions are company-wide; where they apply is the store scope (above): a role says what, `user_stores` says where.
- **User/role management** (migrations 0006, 0007, 0008). Rules live in triggers, so every write path obeys them; Rust maps their SQLSTATEs and never re-checks (one guard per rule):
  - Every company keeps ≥ 1 active owner (`SSOWN` → 409): deferred constraint triggers on `users.status` and `user_roles`, for every role including superusers. A per-company advisory lock + count in a later statement serializes concurrent removals (test holds one open and watches the other wait); any isolation but READ COMMITTED is refused (a fixed snapshot would count stale rows).
  - No privilege escalation (`SSESC` → 403), app role only, actor = `app.user_id` (unset → refused): grant/revoke a role only if you hold all its permissions; the owner role only by an owner (it has no permission rows, so it's an explicit check); add/remove only permissions you hold, on roles whose permissions you hold (rename/delete too); act on a user (rename, disable, enable, reset, roles) only if they don't outrank you (owner target → owner actor). A password reset hands over the account, so it needs strictly more (target's permissions ⊊ actor's; 0007): a direct peer reset is refused; owners reset anyone but themselves, co-owners included (they could demote first anyway, and it's the only recovery until self-service reset exists). Lowering someone else's permissions needs the same reach as a reset (0008), judged on what they hold before the write, so a peer can't be stripped and then reset: removing a role from a user (always, even a role they also get elsewhere) and removing a permission from a role (for every holder but owners, even one who also gets it through another role: that exemption would read the other role, and two concurrent edits, one per role, would both pass) need target ⊊ actor; owners lower anyone, co-owners included (the last-owner rule still binds); lowering yourself is allowed in the database (the API's self-rule 409s it). Deleting a role lowers nobody (assigned roles are refused). `replace_roles`/`replace_permissions` remove before they add, so a swap is judged on the target as it was, not on the set the same request just raised (test-checked). Disable keeps the "don't outrank" rule: it hands over nothing, leaves permissions untouched (a disabled peer still can't be demoted or reset) and enabling undoes it. BEFORE triggers: an AFTER trigger would already count the change as held.
  - Owner role immutable; default roles renamable/editable but never deleted (`SSROL` → 409). Any owner-role permissions edit is 409 with one message, even a set that changes no row (`[]`): `identity_assert_role_permissions_editable` (0007) is called by the trigger and by `replace_permissions` before touching rows. Deleting an assigned role → 409 (FK `ON DELETE RESTRICT`), never a silent unassign.
  - Passwords the app writes are temporary (`must_change_password` stays true); disabling a user or issuing a temporary password revokes their session rows (`identity_end_sessions_on_lockout`, SECURITY DEFINER), so re-enabling revives nothing. `auth_create_session` locks the user `FOR SHARE` (0006) and takes the hash the login verified (0007, old signature dropped): a login racing a disable or a password reset/change waits for it, re-reads the row and is refused (P0002 → the uniform 401; both test-checked).
  - Temporary passwords: `TemporaryPassword` (16 symbols from a 31-char unambiguous alphabet, `xxxx-xxxx-xxxx-xxxx`, ~79 bits), returned once as `RevealedPassword` (redacted `Debug`), only the hash stored. `verify.sh` greps the log for them.
  - Self-rules (Rust, 409): no disabling yourself, no changing your own roles, no resetting your own password (use `/auth/password`, which asks for the current one). The reset rule (0007) also refuses a self reset in the database (`SSESC`), a second guard behind the 409 for any other write path.
  - Another company's user/role id = 404, same body as an unknown id (RLS hides it; body role ids are checked before insert).
- Routes (`identity` module): `POST /auth/signup` (creates company + owner, 201 + cookie), `POST /auth/login` (204 + cookie), `POST /auth/logout`, `GET /auth/me`, `POST /auth/password`. Signup and login don't return the user: the web calls `/auth/me` next. Management (`users.manage`): `GET|POST /users`, `GET|PATCH /users/{id}`, `POST /users/{id}/disable|enable|password-reset`. Roles (`roles.manage`): `POST /roles`, `PATCH|DELETE /roles/{id}`, `GET /permissions`; `GET /roles` takes either permission (`AnyOf`).
- `POST /auth/password` (`AnySession`, so it works with a pending change — that's how a temporary password is replaced): verifies `current_password`, stores the new hash, clears `must_change_password` and revokes every other session of the user, keeping the caller's (204). `auth_change_password` (migration 0004) is keyed by the session token hash, not a user id, so the app role can only change the password of the session it holds; it only writes if the stored hash is still the one verified (concurrent change → 409).
- Wrong `current_password` → 422 with a fixed message (not 401: the caller is logged in, and the web reads 401 as "session ended" and 403 as "password change required"/missing permission). It records a failed attempt for the user's email, sharing login's limit both ways; a success resets it. A new password outside the policy or equal to the current one → 422, not counted.
- Login failures (unknown email, wrong password, disabled user, password outside the policy, malformed email) all return the same 401 body. All but the malformed email record a failed attempt; the first three also spend one argon2 verification.
- Rate limit, checked before hashing: 5 failures per email (reset by a success or a new password: guesses at a replaced password don't count, so a reset user logs in at once; `users.password_changed_at`, stamped by a trigger in the hash's transaction, invisible and unwritable for the app role, 0007) or 50 per IP (never reset) within 15 minutes → 429 with `Retry-After`, even for the right password.
- Signup limit: 10 attempts per client IP per hour → 429 with `Retry-After: 3600`. The attempt is claimed in the use case, before field validation and hashing, so 409s, field-validation 422s and 503s count; bodies the `Json` extractor rejects (malformed 422, 415) never reach it and cost neither a DB write nor a hash. A refused attempt isn't recorded. Claim = count + insert in one function under a per-IP advisory lock, so concurrent requests can't overshoot (test-checked).
- Attempt retention: `bin/server`'s pruning task (`workers.rs`, `serve` only) deletes login and signup attempts older than 24 h at startup and then hourly; failures are logged, never fatal; it stops on graceful shutdown. A const assert keeps the retention longer than every limit window.
- Client IP = TCP peer by default (login and signup limits). Behind a reverse proxy set `TRUST_X_FORWARDED_FOR=true` (the last entry of the last header is used; an unparsable or non-ASCII one falls back to the peer with a `warn!` carrying the first 64 chars, its length and the peer — test-checked), or every user shares the proxy's IP and its limit. `verify.sh` runs this way with a unique IP per run, so repeated runs don't trip the signup limit. Never enable it without a proxy in front: clients could pick their own IP.
- Domain types in `identity-domain` (`Email`: ASCII, trimmed, lowercased; `Name`: trimmed, 1–100 chars, no control characters) are at least as strict as the table CHECKs; a test runs generated values through the real CHECK expressions, so valid input can't turn into a 500.
- Request DTOs take passwords as `RawPassword` (redacted `Debug`), never `String`. `verify.sh` greps the server log for the password and the session token.
- Signup's 409 reveals that an email is registered. Accepted until email verification exists.
- Foreign keys are composite with `tenant_id` (`(tenant_id, product_id)`), so a cross-tenant reference can't exist even outside RLS.
- A test fails if any table lacks RLS enabled + forced (only `_sqlx_migrations` is exempt).
- **Store scope** (migration 0013). Store-scoped tables (`stores`, `user_stores`, `store_prices`, `store_price_changes`, `stock_entries`, `stock_entry_items`, `write_offs`, `units`; `unit_movements` via its unit) have a policy `store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[])` for reads and writes: owners get every store of the company, anyone else the stores in `user_stores`; no tenant or no `app.user_id` → none. The function is SECURITY DEFINER (a policy on `user_stores` reading `user_stores` would recurse) and filters by `current_tenant_id()` by hand. `(SELECT …)` makes it an InitPlan, once per statement. A store the caller can't access is invisible → 404, like another company's id; Rust never checks scope itself. Creating a store is the one write outside it (INSERT policy checks the tenant; a trigger makes a non-owner creator a member, visible from the next statement — no `INSERT … RETURNING`). Transfers (0015) extend it: a transfer, its lines and its units in transit are visible to the origin's and the destination's users (`units` policies `in_transit_visible`/`_receive`/`_send`; only the destination's users move a unit in transit, only the origin's send). Store names are company-wide through `inventory_store_directory()` (SECURITY DEFINER, tenant by hand): a transfer and a unit's history name the other store; stock stays scoped. Counts (0017) and sales (0021) belong to their store.

### Stock model

- One row per physical item (`units`), each with its own printed code. **Quantity is never stored**: stock = count of `status = 'in_stock'` units (per store, lot, variant). Net content (50 ml) is a catalog attribute, never stock math; each size is its own catalog variant.
- A unit belongs to a lot (variant + optional manufacturer code + optional expiry; unique per variant/code/expiry with NULLs not distinct — no lot/no expiry is one lot per variant) and to the entry line it arrived with (cost per unit from there; composite FK so unit, item, lot, variant and cost can't disagree).
- Migrations: 0015 transfers, 0016 the unit life cycle as named changes, 0017 counts, 0022 the sale rules of the guard (sell / return_sale).
- Life cycle (`units_guard` → `inventory_unit_change` + `inventory_assert_unit_change`, 0016–0017; mirrored by `inventory_domain::UnitChange`/`UnitStatus::apply`; `unit_changes.rs` makes every change from every status with its context and requires the same answer and movement kind): `sell` (in_stock → sold), `write_off` (in_stock → written_off, same store), `send` (in_stock → in_transit, into an open transfer from its store), `receive` (in_transit → in_stock at the destination, transfer open), `return` / `lose_in_transit` (back in stock / written off at the origin, only once the transfer was completed that way), `return_sale` (sold → in_stock, same store), `move_by_count` (in_stock → another store, by a closed count that scanned it with `bring_here`, once). Anything else is SSUNT, so nothing is sold or written off twice (concurrent: the row lock queues the second, which re-reads and is refused — test-checked). `UnitStatus::change_to` keeps the plain status edges people ask for. A sold/written-off unit keeps the store it left from (lost in transit: the origin); `store_id` is NULL only in transit, `transfer_id` set then (kept after: the unit's last transfer).
- Movements (`unit_movements`): append-only history written by a SECURITY DEFINER trigger on every insert and status/store change, with the actor (`app.user_id`, unset → `SSACT`) and the reference (entry / write-off / transfer / count / sale). `from_store`: where it was, or the origin while in transit; `to_store`: where it is, or the destination it is headed to. The app role only SELECTs it. `at` is `clock_timestamp()` (0023), the time of the write after the row lock, never `now()`: a change queued behind another on the same unit began earlier, and the history (ordered by `at`, id) must follow the order of changes (test-checked).
- Only `inventory` writes stock. Sales change units through `inventory`'s lib.rs inside their own transaction (see "Sales"); the movement trigger records them.
- Expired = lot `expires_on` < today in America/Fortaleza. "Today" = `inventory_local_date(instant)`; reads pass the injected `Clock`'s instant as a parameter, so tests pin it (`FixedClock`, UTC-3 midnight boundary test-checked). A sale is refused for an expired unit by the unit guard, judged on the sale's `sold_at` (the same clock's instant, written on the row).
- Every stock document carries an idempotency key: `UNIQUE (tenant_id, idempotency_key)` + `ON CONFLICT DO NOTHING`; a repeat waits for the first transaction and returns its document (200), never a second one.

### Catalog (`crates/catalog`, migrations 0009–0011, 0018)

- Brands, categories (2 levels), tags, products → variants (label, weight, sale price, barcodes), price history, photos. `catalog.manage` writes (owner implicitly; manager and stock_operator by default); any session reads. Lots, expiry, units, stock and cost price belong to inventory.
- Rules live in the database, mapped to HTTP in `app/error.rs`, never re-checked in Rust before writing (`catalog-domain` gives field-level 422s on input; a test runs its values through the real CHECK functions):
  - ≥ 1 active variant per product (`SSVAR` → 409) and, with 2+ active variants, a label on each (`SSLBL` → 422): deferred constraint triggers on `products`/`variants` with a per-product advisory lock + count, READ COMMITTED only (same shape as the owner rule; concurrency test-checked). Distinct active labels ignoring case: partial unique index (→ 409).
  - Categories: depth via a composite FK on a generated `level` (a parent must be level 1, a category with children can't move under another). Names unique per company (siblings for categories), ignoring case, by unique indexes on `lower(name)`.
  - Barcodes: GTIN-8/12/13/14 with check digit (`catalog_gtin_is_valid`, mirrors `Gtin`). Identity = GTIN-14 (left-padded with zeros: a 12-digit UPC-A and its 13-digit EAN spelling are one barcode): PK `(tenant_id, gtin14)` on a generated column (0011) mirroring `Gtin::gtin14`; lookups and search compare it; `code` keeps (and the API returns) the spelling saved. Writes use `ON CONFLICT DO NOTHING`, then look up the holder → 409 naming barcode and product.
  - Price history: `AFTER INSERT OR UPDATE OF sale_price_cents` SECURITY DEFINER trigger records every price set or changed (create included, unchanged price skipped) with `changed_by = app.user_id` (unset → `SSPRC`). The app role only SELECTs the history; no DELETE on products/variants (archive instead); brands/categories/tags in use → `ON DELETE RESTRICT` → 409.
  - Photos: `position` 0..7, unique per product (DEFERRABLE, so one UPDATE reorders) → at most 8; uploads lock the product row and take the lowest free slot.
- Photo storage: port `catalog::PhotoStorage` (object-safe, boxed futures), adapters `LocalPhotoStorage` in `MEDIA_DIR` (default `var/media`, gitignored; `verify.sh` uses a temp dir) and `R2PhotoStorage` (Cloudflare R2 over its S3 API, `https://<account>.r2.cloudflarestorage.com`, region `auto`; `rusty-s3` signs a presigned URL per request, valid 60 s, `reqwest` sends it; reqwest errors are logged `without_url()` since the URL carries the signature). `PHOTO_STORAGE=local|r2` (blank = local); `r2` needs `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (startup fails naming every missing one; `bin/server/src/photo_config.rs`, parsed through an injected lookup so tests need no `set_var`). Photos are still served by the API (RLS, same headers), buffered (≤ 5 MiB), never from a public bucket. Tested against an in-process fake S3 (`crates/catalog/module/tests/r2_storage.rs`), never real R2. Secrets are `catalog::SecretText` (`Debug` = `[REDACTED]`, no `Display`). Keys are 32 random bytes in hex (CHECK `^[0-9a-f]{64}$`), never client input. Content type sniffed from magic bytes (JPEG/PNG/WebP), dimensions via `imagesize` (headers only), ≤ 5 MiB (route-only body limit 5 MiB + 64 KiB; over → 413). File first, then row; delete row, then file: a failure leaves at worst an orphan file (logged), never a row without its file. `GET /catalog/photos/{id}`: RLS → other company 404, `Cache-Control: private, max-age=86400`, `nosniff`. Tests use the named fake `MemoryPhotoStorage` (support/photos.rs) or the OS temp dir.
- **Photo readings** (migration 0018): `POST /catalog/photo-readings` (`catalog.manage`, multipart field `photo`) reads a product photo with a vision model and returns suggestions for the new-product form (`PhotoReading`: `name`, `label`, `brand_id`, `brand_on_label`, `category_id`, `tag_ids`, `description`, `barcode`, `uncertain`). Nothing is stored. Order (`app/photo_readings.rs`): file checks (> 5 MiB 413, not JPEG/PNG/WebP **415** — uploads answer 422 there, unchanged —, broken header 422, missing field 422) → no reader 503 with the fixed detail `READING_NOT_CONFIGURED` ("photo reading is not configured", which the web matches to hide the feature) → claim (429 + `Retry-After: 3600`) → the company's names in a short transaction → the model call with no transaction open.
  - Port `catalog::ProductPhotoReader` (`reading.rs`), adapter `OpenAiPhotoReader` (`infra/openai_reader.rs`): Responses API, `store: false`, image as a base64 data URL at `detail: "high"`, `reasoning.effort`, 30 s timeout, strict `json_schema`. The instructions are `infra/photo_reading_prompt.md`, verbatim, through `include_str!`. The request is built by a pure function (`infra/openai_request.rs`) and serialized from structs, since a `serde_json::Map` sorts keys and `visible_text` (the evidence) must be the first property. `brand`, `category` ("Parent > Child" / "Parent") and `tags` items are enums of the company's names, plus null; an empty list, a list over 250 names or past the 900-value budget becomes a free string (Structured Outputs refuses empty enums and caps them at 1000 values). The lists also go as JSON next to the image. A refusal, an incomplete answer, a non-2xx (its `error.message`, ≤ 300 chars, goes to the log) or a timeout → `AppError::BadGateway` 502 with a fixed public detail. The key and the image never reach a log (`Debug` of the request shows sizes only).
  - Every value is checked and dropped when it fails (`app/reading_check.rs`, pure): `ProductName`; net content → `catalog_domain::NetContent` (finite, > 0, ≤ 100 000, whole `un`) → label "50 ml" / "7,5 g" / "3 un" (property test: always a valid `VariantLabel` that reads back); brand, category and tags by exact name/path (a brand on the label matching one of hers ignoring case is hers; otherwise it comes back as `brand_on_label`); `Gtin` after removing spaces; description cut to 2,000 chars then the text rules; `is_product: false` → everything empty; `uncertain` renamed to the answer's fields and kept only for fields that survived.
  - Limit: 60 per company per hour, claimed before the model by `catalog_claim_photo_reading` (invoker, inside `TenantTx`, per-company advisory lock + count + insert, like the signup limit; race test-checked). The app role has SELECT and `INSERT (tenant_id)` only. `catalog_prune_photo_readings` (definer, `stockshift_auth`) never deletes inside the last hour whatever cutoff it gets (test-checked); the server's pruning task calls it hourly through `catalog::prune_photo_readings` (retention 24 h, const-asserted above the window) in a `platform::db::NoTenantTx` (app role, no tenant: RLS hides every company's rows; only definer functions reach across).
  - Config: `OPENAI_API_KEY` (blank = off), `OPENAI_MODEL` (default `gpt-5.4-mini`), `OPENAI_REASONING_EFFORT` (`none|minimal|low|medium|high|xhigh`, default `low`). `verify.sh` forces the key blank and `PHOTO_STORAGE=local` for its server and expects the 503. Tests: HTTP with the named fake `ScriptedPhotoReader` (`bin/server/tests/catalog_photo_readings.rs`), the adapter against a fake Responses API on a local port (`crates/catalog/module/tests/openai_reader.rs`, sample answer in `tests/fixtures/`), the limit in SQL (`tests/photo_reading_limit.rs`).
- Listing: summaries carry `category` as `CategoryRef` (a subcategory with its `parent`), sorted by `name_key` (generated `catalog_fold(name)` = `lower(unaccent(…))`, IMMUTABLE wrapper), keyset cursor `(name_key, id)` (base64url JSON, stable under inserts). Search = folded name or active variant label (`strpos`, so `%`/`_` are literal) or exact barcode. Query strings go through `platform::http::Query` (problem+json 422).

### Inventory (`crates/inventory`, migrations 0012–0017)

- Permissions (0012, backfill + `AFTER INSERT ON roles` trigger, `inventory_permission.rs`): `stores.manage` (stores, members, store prices; default manager) and `stock.manage` (entries, write-offs; default manager, stock_operator). Reads need a session and stay inside the caller's stores. Members and `/users/{id}/stores` take `stores.manage` or `users.manage`.
- Stores: name unique per company ignoring case, archived not deleted. Archiving a store with units in stock → `SSSTA` 409; a unit enters stock only in an active store. Both sides lock the store row (`FOR SHARE` vs the archive's UPDATE), so an entry racing an archive never leaves stock in an archived store (test-checked).
- Membership (`user_stores`): writes need access to the store (policy) and identity's "don't outrank" rule toward the target (`identity_assert_outranks` from a BEFORE trigger, app role only → `SSESC` 403). Not the strictly-below reach of a demotion: leaving a store takes nothing from the account and is undone by adding back. `PUT /stores/{id}/members` diffs and touches only changed rows (removals first).
- Store prices: override per store and variant; effective = override ?? catalog price. Every set/change/removal goes to `store_price_changes` by a SECURITY DEFINER trigger with the actor.
- Unit codes: 7 symbols of `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, 6 random (OS RNG, rejection-sampled) + 1 check symbol so that Σ i·index(cᵢ), i = 1..7, ≡ 0 (mod 31): any single wrong symbol and any swap of two different symbols fails. Example `7K3QX9M`. QR payload `SS1:` + code; `UnitCode::parse` accepts either, any case, trimmed. Unique per company (`units_code_key`); a collision is skipped by `ON CONFLICT` and retried with fresh codes (port `UnitCodeSource`, adapter `OsUnitCodes`, fake `ScriptedUnitCodes`). `inventory_unit_code_is_valid` (CHECK) agrees exactly with Rust (generated-sample test).
- Sizes (deferred constraint triggers, `SSQTY`): an entry has 1..100 items, each exactly `quantity` (1..500) units — late additions to an old entry fail too; a write-off 1..200 units. Authors (`created_by`) are stamped from `app.user_id`; documents, lots and movements have no UPDATE/DELETE grant; units only `UPDATE (status, store_id, write_off_id)`.
- Write-offs: the units are locked in code order (no deadlock between overlapping sets), then updated; the guard and the composite FK `units_write_off_store_fkey` (write-off of the unit's own store) refuse anything not in stock there, and Rust only explains it (409 "unit X can't be written off: already sold / already written off / in another store / in transit"). `other` needs a note (CHECK).
- Views: `/stock/variants/{id}` (per accessible store: effective price, count, units in transit to it, lots by expiry), `/stock/overview` (per variant: count, in transit to the caller's stores, next expiry, per-store counts; `search` via the catalog, `expiring_within_days`, keyset cursor over the sorted list — fine for a reseller's few thousand variants), `/stock/units/{code}` (with history), `/stock/entries` (keyset on `(created_at, id)`), `/stock/products?product_ids=a,b[&store_id]` (a page of the product list, 1..100 ids like `variant_ids`, malformed/too many → 422: per product of the company in the order asked, zeros included, unknown/other-company ids absent — `in_stock` units in the caller's stores, expired and archived variants' included, and `lots` = distinct lots among them; product → variants through `catalog::product_variants`; `store_id` = only that store, the web's current store: a store the caller can't access, another company's or an unknown one counts zeros by the store policy, never a 404, test-checked). In transit counts in no store's `in_stock`.
- Transfers (0015, `stock.manage`): `POST /stock/transfers` (origin the caller accesses, any active destination of the company — `GET /stock/transfer-destinations`; idempotent; units locked in code order, refusals "unit X can't be transferred: why"), `GET /stock/transfers[?store_id&status&cursor]`, `GET /stock/transfers/{id}`, `POST …/receive` (destination only: `FOR UPDATE` applies the update policy, visible-but-unlockable → 403; a code already received is a no-op, one not in the transfer → 409; completed → 409 in Rust, since a receipt touches no row the database could refuse), `POST …/complete {missing: return|lost}`. Completing is one `UPDATE transfers` whose SECURITY DEFINER trigger settles what is still in transit (the destination's people may not access the origin): back in stock at the origin, or one write-off of the origin (reason `lost`, `transfer_id`). Twice → SSTRF 409; units left without `missing` → SSTRM 422. Lines (`transfer_units`: code/variant/lot copied under a composite FK, state) are written only by a definer trigger from each unit's change, so both sides read the transfer after the unit left their scope; one open line per unit (partial unique). A send locks its transfer `FOR SHARE` (definer `inventory_lock_transfer`), so nothing stays in transit in a completed transfer; no other change locks it (they already hold the unit row, and receive/complete lock the transfer first: the reverse order could deadlock — test-checked). Stores with an open transfer (either side) or an open count can't be archived; `inventory_assert_store_active` is now definer (a destination may be invisible to the sender, and an invisible row was neither checked nor locked). Write-off sizes: 1..200 for people's, ≥ 1 for a completion's or a count's. A deferred trigger runs as the role that queued its event (PostgreSQL, checked): the completion's checks run as `stockshift_auth`, so they see the origin's units.
- Counts (0017, `stock.manage`): `POST /stock/counts` (one open per store: partial unique index; `ON CONFLICT DO NOTHING` then key → replay, else 409 naming the open count), `POST …/{id}/scans` (any company unit by code — composite FK to `units (tenant_id, code)`, unknown → 404 — also of stores the counter can't see: it is in their hands; twice = no-op; the scan trigger locks the count `FOR SHARE`, closed → SSCNT 409), `GET /stock/counts[?store_id&status&cursor]`, `GET …/{id}` (expected = in stock in the store now; missing; unexpected with why), `POST …/close {missing: write_off|keep, bring_here}`. Closing is one `UPDATE`: a definer trigger records the lines (`stock_count_lines`, so a closed count reads as it closed), then an invoker trigger applies the decision as the closer — `bring_here` moves scanned units in stock elsewhere under the store policy (stores the closer can't access are only reported), `write_off` writes off the missing ones in one write-off naming the count (units locked first, so a racing sale can't leave it empty). Lines for scanned units of invisible stores come only through `inventory_count_lines()` (code, variant, lot, why). The guard lets a count move or write off only what its lines and decision say, once.
- Concurrency (test-checked with `pg_stat_activity` lock waits): receive vs complete serialize on the transfer row; scan vs close on the count row; a unit's row lock serializes everything else. Every path that takes several units locks them in code order (write-offs, transfer sends, count closings — `bring_here` too since 0022 —, sales, cancellations), and `FOR NO KEY UPDATE`, never `FOR UPDATE`: a count closing holds KEY SHARE on every unit it lists (its lines' FK) before locking the ones it changes, and `FOR UPDATE` conflicts with KEY SHARE, so a sale and a closing deadlocked (0022).

### Sales (`crates/sales`, migrations 0019–0022)

- Permissions (0019, backfill + `AFTER INSERT ON roles` trigger, `sales_permission.rs`): `sales.create` (sell, read the sales of one's stores, create/edit customers; default manager, seller), `sales.cancel` (default manager only: a seller who could cancel could pocket the refund), `costs.view` (see costs and profit; default manager, stock_operator; never seller). Reads of sales and customers take either sales permission (`AnyOf`).
- **Costs never leave the server without `costs.view`.** `platform::auth::cost`: `CostCents` (read from and written to cost columns by sqlx; no `Serialize`, `Display` or getter; `derive` keeps a value computed from it — profit — hidden) becomes a response value only through `CostSight::of(&AuthContext).show(cost)` → `ShownCost` (`null` without the permission). Infra rows carry `CostCents`, never `i64`. Guards: `bin/server/tests/cost_fields.rs` fails on any cost/profit property of a non-`*Request` schema in `openapi.json` that isn't a `ShownCost`, and walks every cost-bearing route's JSON as a seller (and a custom role with `stock.manage` but not `costs.view`, entry created and replayed) requiring no non-null cost. Entry creation still types costs (`stock.manage`).
- Customers (0020): company-wide (tenant policy), name 1..120 (`catalog_text_ok`), phone optional, stored as digits: area code (2 digits, no 0) + 8-digit landline starting 2..5 or 9-digit mobile starting 9 (`sales_phone_is_valid` = `sales_domain::Phone`, exact, sample-tested); input may have spaces, `()-.+`, a leading 55 (12–13 digits) or trunk 0 (11–12 digits). One per phone per company, archived ones included (`customers_phone_key` → 409 naming the phone). Archived, never deleted; archived customers can't be named on a new sale (`SSCUS` 409). Search: folded name (`catalog_fold`, `strpos`) or, for a phone fragment (digits and `()-.+ `, ≥ 2 digits), phone digits; keyset `(name_key, id)`.
- Sales (0021): store-scoped (0013's policy on `sales`, `sale_lines`, `sale_payments`, `sale_refunds`). Rules in the database, mapped in `app/error.rs`:
  - A unit is sold only into a live (`completed`) sale of its store, not expired on the sale's date (`inventory_assert_sale_change`, unit guard, 0022, `SSUNT`), with `units.sale_id` set (CHECK `units_sale_matches_status`) pointing at its line in the same store (deferred FK `units_sale_line_fkey`); the line copies code, variant, lot and cost from the unit under `sale_lines_unit_fkey`; the price is the store's effective price at sale time (computed by the server, never sent by the client). One live line per unit (`sale_lines_one_live_key`). `return_sale` only once the sale is cancelled; a definer trigger marks the line `returned`. `sale_id` changes only with sell/return_sale.
  - A sale adds up, at commit (deferred, `SSSUM` → 422): 1..200 lines, subtotal = Σ line prices, payments = total, refunds = received (`sales_received_cents`: every payment but fiado; the installments slice redefines it), live sale ⇒ every line sold by it, cancelled ⇒ every line returned (`SSSAL`). CHECKs: 0 ≤ discount ≤ subtotal, total = subtotal − discount, payments/refunds > 0, ≤ 10 rows. `sales-domain` computes the same (`SaleTotals`, `settle_payments`, `settle_refunds`, property-tested; values run through the real CHECKs) and gives the 422s first ("payments add up to X cents but the total is Y cents").
  - Discount on the total only: `{cents}` or `{percent}` (0..100, ≤ 2 decimals), stored as resolved cents; percent rounds half up to the cent (`(subtotal × bp + 5000) / 10000`). A 100 % discount → total 0, no payments.
  - Payments are rows (`cash`, `pix`, `debit_card`, `credit_card`, `fiado`); fiado is refused for now (domain 422 "fiado is not available yet" + CHECK `sale_payments_no_fiado_yet`, which the installments slice drops; installments will reference a fiado payment through `UNIQUE (tenant_id, id, method)`). Refunds: same methods but fiado (no store credit).
  - Cancel whole sales only: completed → cancelled once (`SSSAL` 409), stamped `cancelled_by/at`, reason optional; refunds come only with the cancellation (`SSSAL`). An archived store refuses the units back (`SSSTA` 409).
  - Idempotent by key (`sales_idempotency_key`, `ON CONFLICT DO NOTHING`, repeat → 200 with the same sale). The units are locked before the key is checked again, so a repeat of a request still in flight waits for it on the same units and then replays it.
- Selling through inventory (`inventory::selling`): `lock_units_for_sale(tx, store, codes, at)` locks in code order and reads each unit as sold in that store (price, cost, lot, refusal); `UnitsForSale::sell(tx, sale)` makes the sell change and explains a refusal unit by unit ("unit X can't be sold: already sold / already written off / in another store / in transit between stores / expired on YYYY-MM-DD", 409); `return_sold_units(tx, sale)`; `unit_for_sale` (no lock) for the selling screen.
- Lock order (0021 header, test-checked in `sales_concurrency.rs`: sale vs write-off, transfer send, count closing and cancellation, two cancellations): a sale creates its row, then locks units in code order; a cancellation locks the sale row (the UPDATE), then its units in code order; no unit change ever locks a sale row.
- Routes: `GET /sales/units/{code}?store_id` (`sales.create`; unit, product, variant, brand, cover photo, lot, expiry, the store's price, `sellable` + `refusal`), `POST /sales` (`sales.create`; 201 / 200 replay), `GET /sales[?store_id&customer_id&status&cursor]` (newest first, keyset `(sold_at, id)`; a store the caller can't access lists nothing), `GET /sales/{id}`, `POST /sales/{id}/cancel` (`sales.cancel`), `GET|POST /customers`, `GET|PATCH /customers/{id}` (PATCH: absent = unchanged, blank phone = removed), `POST /customers/{id}/archive|unarchive`.
- SQLSTATEs: `SSSAL` → 409, `SSSUM` → 422, `SSCUS` → 409, `SSUNT` (explained per unit) → 409, `23505 customers_phone_key` → 409.
- `SalesDeps` is built from the inventory's deps (`FromRef<AppState>`), so one clock: pinning `state.inventory.clock` pins the sale's date.

### Domain types

- Parse, don't validate: `Quantity`, `Sku`, `Money` (cents, `i64`) and ids are newtypes with a single validating constructor. DTO → domain via `TryFrom`.
- Status changes are enum methods that consume `self` and return the next state; the DB column has a matching `CHECK`.

### HTTP, auth, errors

- Handlers state their auth in the signature (`platform::auth::extract`):
  - `Authorized<require::X>` — logged in + permission X, else 401/403 naming the permission. Use cases take that proof as a parameter, so an unchecked call doesn't compile.
  - `AuthContext` — logged in, no permission needed, and no pending password change (403 "password change required").
  - `AnySession` — logged in even with a pending password change; only for `me`, logout and change-password.
  - `Authorized<AnyOf<require::A, require::B>>` — either permission (403 names both).
  - None of these = public. Store scope is not in the proof: the database limits every statement to the caller's stores (see "Store scope").
- Public routes live in `PUBLIC_ROUTES` (`bin/server/src/app.rs`). A test sends an anonymous request to every other operation in `openapi.json` and requires 401; another fails on stale entries.
- Adding a permission: a variant in `permission_catalog!` (`platform::auth::permission`) + an INSERT into `permissions` in a new migration. A test fails when they drift; unknown codes from the DB are dropped (denied), never a panic. Default grants to non-owner roles: backfill existing companies in the migration and add an `AFTER INSERT ON roles` trigger for new ones (pattern: 0009 `catalog_default_role_grants`) — never `CREATE OR REPLACE auth_signup`, which would silently drop another migration's defaults. Test the backfill with `#[sqlx::test(migrations = false)]` + `Migrator::run_to` (`catalog_permission.rs`).
- CSRF: every write (non-GET/HEAD/OPTIONS) passes `reject_cross_origin_writes` — a foreign `Origin`, or `Sec-Fetch-Site: cross-site`, gets 403. Allowed origins come from `ALLOWED_ORIGINS`.
- Session cookie `stockshift_session`: HttpOnly, SameSite=Lax, Path=/, Max-Age 30 days, Secure unless `COOKIE_SECURE=false` (local plain HTTP only; anything but `true`/`false` fails startup).
- The auth extractor records `tenant_id` and `user_id` on the request span, so every log line of an authenticated request carries them. `verify.sh` checks it on a real `/auth/me` request.
- Each module has its own `thiserror` enum; `From<ModuleError> for AppError` maps it with an exhaustive `match`. Error bodies use `application/problem+json`.
- JSON in and out goes through `platform::http::Json`; `axum::Json` is banned in `clippy.toml` (type positions). Bad bodies → 422/415 problem+json naming the field, never echoing the submitted value. Path parameters go through `platform::http::Path` (a malformed id → 422 problem+json, not axum's plain-text 400); clippy can't ban `axum::extract::Path` (the wrapper uses it), so `bin/server/tests/source_guards.rs` greps `src` for it.
- Payment webhooks: signature verified, idempotent by `UNIQUE (provider, event_id)`.
- Side effects (audit, webhooks out, notifications) go through an outbox row written in the same transaction.

### Contract with the web app

utoipa generates `openapi.json`; the web app generates its TS types from it. A test fails if the committed `openapi.json` differs from the code. Register every route through `OpenApiRouter` in `bin/server/src/app.rs`, so no route exists outside the contract. Query-string structs need `#[into_params(parameter_in = Query)]` (the derive defaults to path parameters); `http_api.rs` fails on a path parameter missing from its path.

## Commands

```
scripts/check.sh                                 # fmt + clippy + tests (what the commit hook runs)
scripts/verify.sh                                # boot the real server and smoke-test it
cp .env.example .env && set -a && . ./.env && set +a
docker compose -p stockshift up -d --wait postgres   # Postgres on 127.0.0.1:55432
cargo run -p stockshift-server -- migrate        # apply migrations/
cargo run -p stockshift-server                   # serve on BIND_ADDR
cargo run -p stockshift-server -- openapi > openapi.json   # after any route/DTO change
```

## Verification

No CI yet — everything runs locally.

- **Memory ceiling:** `check.sh` and `verify.sh` re-run themselves in a systemd user scope (`scripts/memory-cap.sh` at the repo root: MemoryMax 6G, no swap; no MemoryHigh — its constant reclaim counted as session-wide pressure and systemd-oomd killed the desktop instead), and `.cargo/config.toml` caps build jobs at 2 with line-tables-only debug info. Three times on 2026-12-09 builds and tests pushed the 15 GB machine into swap and systemd-oomd ended the desktop session; now a build that needs more dies on its own. Never raise jobs or remove the cap to go faster.
- **Enforced:** `scripts/check.sh` = fmt + clippy + tests. The Claude Code hook `.claude/hooks/guard-commit.sh` runs it before every `git commit` Claude runs that has changes under `apps/api`, and **blocks the commit** if it fails or if the hook itself errors (fail closed). It waits for the shared heavy-run lock first (`flock /tmp/claude-<uid>/stockshift-heavy.lock`, up to 20 min, then blocks with "retry"), the same lock parallel agents put around check.sh, verify.sh, cargo and vitest, so two checks never run at once. Commits typed by hand in a terminal bypass it — run `scripts/check.sh` yourself.
- **Required, not enforced:** runtime changes also go through the `verify-api` skill (`scripts/verify.sh`) — the real server, booted and called over HTTP.
- **Changes to the checks are reported, not hidden.** When a commit touches any `.claude/`, `scripts/`, `clippy.toml`, the root `Cargo.toml`, any `CLAUDE.md`, or modifies/deletes an existing file under `*/tests/`, the hook passes the list to Claude, which must name each file and the reason in its summary to the user. Never weaken a check to make a change pass; a changed test needs a stated rule change behind it.
- **Not covered by the hook — never do these to get green:** add `#[allow(clippy::…)]` / `#[expect]` in `src`, edit or delete `#[cfg(test)]` tests inside `src`, or edit an existing migration (add a new one instead).
- A failing check means fixing the code, never the check. **After 3 failed fix rounds, stop and ask the user** with what was tried.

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

- Run with: `scripts/check.sh` (starts Postgres, loads `.env`), or `cargo test --workspace` with `DATABASE_URL` set; `sqlx::test` creates one database per test.
- A guard test must fail when its guard is removed — check it once by disabling the guard (mutation check).
- Every new function gets a test. Bug fixes get a regression test.
- Prefer tests that are hard to fool, in this order:
  - **HTTP tests** (`bin/server/tests/http_api.rs`): real router + middleware + Postgres via `tower::ServiceExt::oneshot`. Every route gets one.
  - **Property tests** (`proptest`, `tests/properties.rs` per crate): state a rule that holds for any input — invariants (a unit code with one wrong or two swapped symbols never passes), idempotency (same key twice = once), round-trips (JSON in/out). Generators must hit the edges (0, ±1, min, max): see `edge_biased_i64` — plain `any::<i64>()` missed a `< 0` vs `<= 0` bug.
  - Unit tests for pure domain rules.
- Flaky tests: never skip, add sleeps, or retry until green. Find the root cause; if you can't, delete the test and say why in the commit message.
- Database: real Postgres per test (`#[sqlx::test]`). Never fake the database — RLS, constraints and privileges are part of the behavior.
- External I/O (payment gateway, storage, clock): named fake structs implementing the port trait, not inline stubs.
- Every invariant above has a test that tries to break it (cross-tenant and cross-store reads/writes, a unit written off twice concurrently, entry sizes, idempotency races, movement tampering, duplicate webhook, expired unit sale).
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
