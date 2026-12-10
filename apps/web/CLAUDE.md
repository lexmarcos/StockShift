# stockshift-web

React + Vite + TypeScript 7 frontend of the StockShift monorepo (Rust backend). bun, Tailwind CSS v4, shadcn/ui.

## Architecture

Feature-based structure (bulletproof-react). Code flows one way: **shared → features → app**.

```
src/
  app/
    routes/              # route modules: compose features, loaders, error boundaries
    provider.tsx         # global providers (QueryClient, Suspense, error boundary, toasts)
    router.tsx           # router config, lazy routes
  assets/
  components/            # shared, feature-agnostic components
    ui/                  # shadcn/ui (managed by the shadcn CLI)
    layouts/
  config/
    env.ts               # zod-validated env
    paths.ts             # route paths + href builders
  features/
    <feature>/           # one folder per domain (products, warehouses, stock-movements…)
      api/               # one file per endpoint
      components/
      hooks/  stores/  types/  utils/   # only the ones the feature needs
  hooks/                 # shared hooks
  lib/                   # preconfigured libs: api-client, react-query, auth, authorization, toasts, service-worker, barcode-decoder, qr-code, label-pdf, device-storage, reachable-stores (`GET /stores`), current-store
  stores/                # global zustand stores
  testing/               # MSW server, FakeAuthApi, renderApp, fakes
  types/                 # openapi.ts (generated) + api.ts (named DTO aliases)
  utils/                 # shared pure functions (gtin.ts: GTIN check digits; money, expiry, dates, variant-words, random-uuid)
build/                   # Vite build guards (login bundle budget) and the service worker policy (pwa.ts), tested by vitest
```

### Import rules

- Shared folders (`components`, `hooks`, `lib`, `stores`, `types`, `utils`) never import from `features` or `app`.
- A feature never imports another feature. Compose them in `app/routes`, passing data and callbacks through props.
- `@/` alias across folders; relative imports inside a feature.
- No barrel files in features: import the file directly (`@/features/products/api/get-products`). Barrels break Vite tree-shaking.
- Enforced by oxlint (`.oxlintrc.json`): `no-restricted-imports` overrides block shared → features/app and features → app; `import/no-cycle` blocks cycles; the project rule `feature-boundaries/no-cross-feature-imports` (`lint/feature-boundaries.js`) blocks any import from one feature into another — alias, relative path, re-export or dynamic `import()` — with no per-feature config.

### Naming

- Files in kebab-case (oxlint `unicorn/filename-case`). Folders in kebab-case too (convention, not linted). `__tests__` is the only exception.
- Components: PascalCase named exports. Route modules: `default` export + optional `clientLoader` and `ErrorBoundary`.
- Hooks `useX`, query options `getXQueryOptions`, schemas `xInputSchema`, input types `XInput`.

### API layer

- `lib/api-client.ts` is the only HTTP client: base URL from `env`, same-origin credentials, JSON in (multipart for files: `api.upload(path, formData, schema)`, no Content-Type of its own), bodies parsed with a zod schema (`api.get(path, schema)`, never a cast). Failures throw `ApiError` (status, English `detail`, `retryAfterSeconds`), `NetworkError` (no answer) or `UnexpectedResponseError` (body breaks the contract). It shows nothing itself: screens map errors to pt-BR in place (`lib/api-error-message.ts` for 429/503/network/5xx, feature maps for their own statuses, e.g. `features/auth/utils/describe-auth-error.ts`). Never show the API's `detail` to users.
- **Exception to "inject via parameter":** endpoint code imports `api` from `@/lib/api-client` directly. Tests replace the network with MSW, not the module.
- One file per endpoint, named after the action (`get-products.ts`, `create-product.ts`, `delete-product.ts`), containing:
  - zod input schema + `z.infer` type (the form reuses this schema);
  - fetcher with an explicit `Promise<...>` return type;
  - queries: `getXQueryOptions()` — the single source of the query key, reused by hook, loader, prefetch and invalidation — plus `useX({ queryConfig })`;
  - mutations: `useX({ mutationConfig })`, invalidating keys from the matching `get*QueryOptions` before calling the caller's `onSuccess`.
- Hierarchical query keys: `['products']`, `['products', { page }]`, `['products', id]`.
- Types come from the API contract: `scripts/api-types.sh` runs openapi-typescript on `apps/api/openapi.json` into `src/types/openapi.ts` (generated, formatted with oxfmt; never edit). `types/api.ts` gives the DTOs names (`MeResponse`, …). After the API's `openapi.json` changes: `bun run api:types` and commit. `bun run check` starts with `api:types:check`, which fails when the file is stale.
- The generator lives in `tools/api-types/` with its own lockfile and TypeScript 5: openapi-typescript needs the TS 5 compiler API, which the app's TypeScript 7 doesn't have.
- Response schemas are typed against the generated DTO (`const meResponseSchema: z.ZodType<MeResponse> = …`), so an API change that the schema doesn't follow fails `tsc -b`.

### API proxy and environment

- The browser only calls same-origin `/api/...`; `vite.config.ts` (`server.proxy` and `preview.proxy`) forwards to `STOCKSHIFT_API_URL` (default `http://127.0.0.1:8081`) and strips `/api`. No CORS; the session cookie is first-party.
- `config/env.ts`: `VITE_APP_API_URL` (default `/api`, must be a same-origin path).
- The API rejects writes whose `Origin` isn't in its `ALLOWED_ORIGINS` (CSRF guard). Phone testing over LAN (`bun run dev --host`) sends `Origin: http://<lan-ip>:5173`, so add that origin to `apps/api/.env` (`ALLOWED_ORIGINS=http://localhost:5173,http://192.168.0.12:5173`) and restart the API. Don't make the proxy rewrite `Origin`: that would turn the dev proxy into a CSRF bypass.

### State

| Kind      | Tool                                | Where                                  |
| --------- | ----------------------------------- | -------------------------------------- |
| Component | `useState` / `useReducer`           | colocated; lift only when needed       |
| Global    | zustand                             | `src/stores/` — only if truly app-wide |
| Server    | TanStack Query                      | `features/*/api/`                      |
| Form      | react-hook-form + zod (`FormField`) | schema imported from the endpoint file |
| URL       | router params / search params       | filters, pagination, selected ids      |

### Routing, auth, errors

- Every route has `path` and `getHref()` in `config/paths.ts`. Never hard-code URLs.
- Routes are lazy-loaded in `app/router.tsx` (`createRoutes()`; the browser and `renderApp` each build their own). `clientLoader` only warms the cache (`queryClient.fetchQuery(getXQueryOptions())`); components still read through `useX`.
- `lib/auth.tsx`: session state, input schemas, login/signup/logout mutations, the session-ended handler and the route guards. `GET /auth/me` (`getMeQueryOptions`) is the single source of "who is logged in": `null` = anonymous (401). Login and signup call `/auth/me` afterwards (they return no body) and fail with `SessionNotKeptError` if the cookie didn't stick. Logout removes every cached query except the session.
- Guards are layout routes in `app/router.tsx`: `ProtectedRoute` sends anonymous visitors to `/entrar?redirectTo=<path>`; `GuestRoute` sends a logged-in visitor of `/entrar` or `/criar-conta` to `redirectTo` (checked by `utils/safe-redirect.ts`: in-app paths only) or `/`. The decision is `protectedRedirect()`.
- **Forced password change.** While `/auth/me` says `must_change_password`, `ProtectedRoute` sends every page except `/conta/senha` there, with `redirectTo` = the page asked for (the API answers 403 to everything else anyway). Logout stays available on that screen. After `POST /auth/password` the mutation reloads `/auth/me` before navigating (or the guard would bounce back), then goes to `redirectTo` or `/` with the toast "Senha alterada". The same screen is the voluntary change, with "Cancelar" instead of "Sair".
- **Global 401.** Every 401 the API answers passes through `onUnauthorized` in `api-client.ts` (calls that read 401 as their own answer pass `ownsUnauthorized`: logout). `SessionExpiryWatcher` (rendered by `AppProvider`) connects it to `endExpiredSession`: if a user was cached, it drops every cached query, sets the session to `null` and shows "Sua sessão terminou. Entre de novo." (parallel 401s act once: after the first the session is already `null`; the fixed toast id keeps back-to-back session ends from stacking); `ProtectedRoute` then redirects to login with `redirectTo`. With no cached user (the first `/auth/me` check, a wrong password on login or signup) nothing ended and nothing happens, which also rules out loops. A later `/auth/me` 401 (refetch after expiry) counts. Screens don't handle 401 themselves.
- **Current user.** `useUser()` reads the user `ProtectedRoute` rendered with (a context it provides), never the session query: when a 401 clears the session, query observers hear of it a tick later, and a screen that re-rendered in that gap (its own state, a media query) used to read `null` and crash. Screens under `ProtectedRoute` can't see `null` by construction; `src/lib/current-user.test.tsx` reproduces the old crash. Guards use `useMe()`; screens use `useUser()`; tests of a lone component wrap it in `CurrentUserProvider`.
- `lib/authorization.tsx`: `PERMISSIONS` (codes the web checks), `hasPermission(user, code)`, `hasAnyPermission(user, codes)` and `<RequirePermission permission>` (one code, or a list = any of them) (a page someone without the permission reaches shows "Você não tem acesso a esta página" with a way back to Conta). Client checks are UX only — the Rust API enforces. A list answering 403 (permission removed mid-session) reloads `/auth/me` and shows the same message (`components/feedback/list-states.tsx`; `ListFailure describe` words the rest per feature).
- Error boundaries at three levels: app (root route `ErrorBoundary` = `app/route-error.tsx`, plus `HydrateFallback` while the first chunk loads), route (`ErrorBoundary` export), and section (wrap independent widgets so one failure doesn't break the page).
- `config/env.ts` validates `VITE_APP_*` variables with zod and fails fast listing the bad keys.
- **Toasts**: Base UI toast via shadcn `ui/toast.tsx` (local fixes: anchored at the top so it never covers bottom-pinned actions, 16px on phones, pt-BR labels, `ease-fluid`, reduced motion). The app creates one manager (`createToasts()` in `lib/toasts.tsx`) and passes it to `AppProvider`; screens call `useShowToast()({ tone, title })`, code outside React `showToast(notifier, notice)`. Warning/error tones are announced urgently. An action toast stays 8 s, or until answered with `action.persistent` ("Atualizar"). Tests find toasts with `findToast` / `queryToasts` (`testing/find-toast.ts`).
- Links that look like buttons are real links: `<Link className={buttonVariants(...)}>`. `Button render={<Link />}` makes Base UI announce them as `role="button"`.

## shadcn/ui Components

All components live in `src/components/ui/`. **Always use them** to build screens — don't recreate buttons, inputs, modals, cards, etc. Check the list before building any UI.

Do **not** add utility classes that override the component's built-in styling — no custom colors, typography, border radius, spacing, or shadows. The design system already handles these. Only use layout/positioning classes (flex, grid, gap, width, height, padding, margin) to compose components into screens.

Project setup (`components.json`): style `base-luma`, base **Base UI** (custom triggers use `render`, not `asChild`), icons **Hugeicons** (`@hugeicons/react`), `cn` from the `cn` package. Add components with `bunx --bun shadcn@latest add <name>` and follow the `shadcn` skill in `.claude/skills/`. Components here carry local fixes (touch sizes, a11y types, lint): when the CLI offers to overwrite one (`button.tsx` comes with most), answer no — `yes n | bunx --bun shadcn@latest add <name>` — and re-check new files against oxlint and the guards.

## Code style

- Functions: 4-20 lines. Split if longer.
- Files: under 500 lines. Split by responsibility.
- SRP: one thing per function, one responsibility per module.
- Specific names — prefer names with <5 grep hits in the codebase.
- Explicit types. No `any`.
- Zero duplication. Extract shared logic.
- Early returns over nested ifs (max 2 levels).
- Error messages must include the offending value and expected shape.

## Comments

- Write WHY, not WHAT.
- Keep existing comments — they carry intent.
- Docstrings on public functions: intent + one usage example.
- Reference issue numbers / commit SHAs when a line exists because of a specific bug or upstream constraint.

## Tests

- Run with: `bun run test` (vitest). Not `bun test` — that runs Bun's own test runner.
- Tests that read repository files from disk (`node:fs`) are named `*.repo.test.ts(x)`: only `tsconfig.repo-tests.json` gives them Node types; app code has none, so it can't use `node:fs` by accident.
- Every new function gets a test. Bug fixes get a regression test.
- Mock external I/O with named classes, not inline stubs. The network is MSW (`src/testing/test-server.ts`, started in `setup-tests.ts`; an unhandled request fails the test). `FakeAuthApi` is an in-memory `/auth` API (accounts, session, password change with the API's real 422 details, `endSession()` for a session ended server-side, scripted failures, `hold()` for pending states); `ScriptedEndpoint` answers one path for api-client tests; `renderApp(url, { api, access, device })` renders the real routes and providers in a memory router and returns the `FakeMediaQueries` (`media`) to flip viewports. `FakeAccessApi` (users and roles) shares `FakeAuthApi`'s session and enforces the API's self, last-owner, protected-role, in-use and duplicate rules with the real details; `testing/access-fixtures.ts` has an owner session with a team and `chooseAction` (action sheet on phones, dropdown on desktop). `FakeCatalogApi` (`renderApp(url, { catalog })`) reproduces the catalog API on the same session (403 on writes without `catalog.manage`) with its exact English details and check order (`testing/fake-catalog-rules.ts` mirrors `crates/catalog/domain`): 60-char names unique ignoring case, two category levels, in-use deletes, GTIN (its own check, independent of the app's), barcodes company-wide as GTIN-14 with the saved spelling in the 409, labels on 2+ active variants and "label the existing variant first" on an add, last active variant, 50 variants, 20 tags, 1,000,000 g, accent-insensitive search, top-level category counts including subcategories, malformed barcode lookup 422 / unknown 404, photo sniffing, 413, sides and count; `testing/catalog-fixtures.ts` has `catalogSession`, `openCatalog`, `pickOption` (native select / listbox), `shownBrl` (Testing Library collapses the no-break space Intl puts after "R$", so match prices with it) and `preloadCatalogRoutes` for `beforeAll` (a cold lazy route can outlast the first `findBy*` on a busy machine).
- MSW stays on 2.x: vitest runs on Bun here (no Node), and MSW 3 intercepts `fetch` at Node's socket layer, which Bun lacks, so requests escape to the real network.
- Tests must be F.I.R.S.T.
- Waiting ceilings: Testing Library's `asyncUtilTimeout` is 5 s (`setup-tests.ts`) and vitest's `testTimeout` 15 s (`vite.config.ts`). The 1 s default failed route tests that pass alone whenever several agents were compiling Rust (load ~19 on 12 cores). They only bound waiting; an element that never appears still fails.
- Flaky tests: never skip, add sleeps, or retry until green. Find the root cause; if you can't, delete the test and say why in the commit message.
- A failing check means fixing the code, never the check. After 3 failed fix rounds, stop and ask the user with what was tried.

## Dependencies

- Inject via constructor/parameter, not global/import. Exception: `api` from `@/lib/api-client` (see "API layer").
- Wrap third-party libs behind a thin interface owned by this project.

## Formatting

- `bun run format` (oxfmt, Prettier-compatible; config in `.oxfmtrc.json`). Formats TS/TSX/JS, JSON, CSS and Markdown, sorts Tailwind classes in `className`, `cn()` and `cva()`, and sorts imports (Node built-ins → packages → `@/` internal → relative, alphabetical, blank line between groups). Don't discuss style.

## Checks

- `bun run check` = `typecheck` (`tsc -b`, TypeScript 7) + `lint` (oxlint `--type-aware --deny-warnings`) + `format:check` + `test` + `build`.
- `scripts/check.sh` runs it from any shell, inside a memory ceiling (`scripts/memory-cap.sh` at the repo root: MemoryMax 4G, no swap) with vitest at `maxWorkers: 4` — one jsdom worker per core took ~4 GB and, with Rust builds and agents running, got the desktop session killed (2026-12-09). The Claude Code hook `.claude/hooks/guard-commit.sh` runs it before every `git commit` Claude makes with changes under `apps/web` and blocks the commit on failure. It waits for the shared heavy-run lock first (`flock /tmp/claude-<uid>/stockshift-heavy.lock`, up to 20 min, then blocks with "retry"), the same lock parallel agents put around check.sh, verify.sh, cargo and vitest, so two checks never run at once. Commits typed by hand bypass the hook — run `scripts/check.sh` yourself.
- Commits that change `lint/`, `.oxlintrc.json`, `tsconfig*.json`, `.oxfmtrc.json`, `scripts/`, the `scripts` block of `package.json`, or modify/delete an existing test are reported: the hook passes the list to Claude, which names each file and the reason in its summary to the user.
- **Bundle budget** (`build/login-bundle-budget.ts`, a Vite plugin, so `bun run build` and therefore `check` enforce it): the initial JS of `/entrar` and of `/criar-conta` — entry chunk + route chunk + their static imports — must stay under `LOGIN_INITIAL_JS_BUDGET_GZIP` (205 kB gzip each; 196.5 kB at introduction) and contain no `SHELL_ONLY_MODULES` (`components/layouts/*`, `components/current-store/*`, `lib/current-store`, `ui/sidebar`, `ui/tooltip`), `SCANNER_ONLY_MODULES` (`components/scanner/*`, `lib/barcode-decoder`, `lib/zxing-detector`, `barcode-detector`, `zxing-wasm`) nor `LABEL_ONLY_MODULES` (`components/labels/*`, `lib/qr-code`, `lib/label-pdf`, `lib/page-drawing`, `lib/standard-font-metrics`, `lean-qr`, `jspdf`, `fflate`). The build prints both sizes. Raise the budget only for something the login really needs, and say so in the commit. `vite.config.ts` puts react, react-dom, scheduler and react-router in a `react-vendor` chunk that survives app deploys in the browser cache; don't widen it to all of `node_modules` (signed-in-only libraries would join the login's JS).
- Typecheck must be `tsc -b`: the root `tsconfig.json` has `"files": []`, so `tsc --noEmit` checks nothing and passes on type errors.
- Linter is oxlint, not ESLint: typescript-eslint doesn't support TS 7. Type-aware rules come from `oxlint-tsgolint` (built on typescript-go).

## PWA

The app installs on phones ("Adicionar à tela de início" / "Instalar app").

- **Manifest**: static `public/manifest.webmanifest` (pt-BR, `standalone`, `start_url`/`scope` `/`, colors = light `--background`), icons in `public/icons/` (192/512 plain and maskable, 180 px opaque `apple-touch-icon`), iOS and `theme-color` (light/dark) tags in `index.html`. `src/pwa-manifest.repo.test.ts` checks fields, icon sizes and colors against `index.css`. Icons are drawn from the logo mark by `scripts/generate-pwa-icons.py` (Pillow); rerun it after changing the mark or `--primary`.
- **Service worker**: vite-plugin-pwa (Workbox `generateSW`), policy in `build/pwa.ts`, built only by `vite build` and registered only in production builds (`app/index.tsx`, after `load`, from its own chunk): dev and tests have none. A preview build leaves its worker on the origin (localhost:5173, the `*.ts.net` address); the dev server answers `/sw.js` with a worker that clears the caches, unregisters itself and reloads (`devWorkerReset` in `build/pwa.ts`), so dev never keeps showing an old build. It **precaches** the built shell (`js, css, html, svg, png, webmanifest, woff2`), serves the precached `index.html` for navigations (offline too), and caches the decoder's `.wasm` at runtime after first use (CacheFirst). It **never answers or caches `/api`** (authenticated, per-user data): navigations under the API prefix are on `navigateFallbackDenylist`, and no runtime route matches it. `build/pwa.test.ts` runs Workbox's own route matching against API URLs; never add a runtime route for `/api`.
- **Updates** (`lib/service-worker.ts`): a new version installs in the background and waits (`skipWaiting: false`). The app shows a persistent toast "Nova versão disponível" with "Atualizar"; only that button activates it and reloads (`controllerchange`). Never reload on your own: the user may be mid-form. The app checks for a new version whenever it comes back to the screen.
- **Offline**: the shell opens from the precache; the session check is paused by TanStack while offline, so the guards show `FullScreenOffline` ("Sem internet…") and continue when the connection returns. Lie-fi ends in the usual "Sem conexão com o servidor" error.
- Production hosting (not in this repo yet) must serve `sw.js` and `index.html` with `Cache-Control: no-cache`, hashed `/assets/*` as immutable, `Permissions-Policy` allowing `camera=(self)`, and a CSP (if any) with `'wasm-unsafe-eval'` for the decoder.

## Camera scanner

`<BarcodeScanner open onClose onDetected={({ format, value }) => …} formats={["qr_code", "ean_13", "ean_8", "upc_a"]} />` from `components/scanner/barcode-scanner.tsx` (lazy: its code loads the first time it opens; the build fails if it reaches `/entrar`).

- `ResponsiveOverlay fullscreen` (full screen on phones, dialog on desktop), X to close; footer "Digitar código" (manual entry, always available) and "Lanterna" when the camera has a torch (Android Chrome; iPhone browsers don't expose it).
- Rear camera (`facingMode: environment`, 720p), ~5 frames/s, one decode at a time. `onDetected` fires once per code in view (a code counts again after 2 s out of view); vibration on Android, viewfinder flash + "Lido: …" (`aria-live`) everywhere. The caller decides whether to close. `feedback` (a node) shows under the camera and under "Digitar código": screens that keep scanning put their running tally and last verdict there, since the scanner covers the screen and overlays never stack.
- Every track is stopped on close, unmount, page hidden and when switching to manual entry; a camera granted after close is stopped on arrival.
- States (pt-BR, with the way out): permission denied (how to allow it on iPhone/Android, "Tentar de novo"), no camera, camera busy/stopped, insecure page (camera needs HTTPS), decoding unsupported.
- Decoding (`lib/barcode-decoder.ts`, the project's interface): native `BarcodeDetector` when it reads all requested formats (Android Chrome); otherwise `barcode-detector`'s ponyfill on `zxing-wasm` (`lib/zxing-detector.ts`, dynamic import, `.wasm` self-hosted — never the jsDelivr default). Product barcodes are reported only with a valid GTIN check digit (`utils/gtin.ts`); a UPC-A read (or typed) as EAN-13 with a leading 0 is reported as its 12-digit `upc_a`, and asking for `ean_13` also reads `upc_a` (`formatsToRead`); `itf` only as GTIN-14. Manual entry follows the same rules (`manual-code.ts`).
- Tests: `FakeCamera` / `FakeMediaStream(Track)` / `FakeBarcodeReader` (`testing/fake-camera.ts`); `lib/zxing-detector.repo.test.ts` decodes the PNG fixtures in `components/scanner/fixtures/` with the real wasm.
- `/conta/leitor` ("Testar leitor", under Conta › Ferramentas) shows the raw value the camera reads (`SS1:…`, GTINs). Real screens scan now ("Ler etiqueta", the entry, the batch write-off), but they act on what they read; this page is kept to check printed labels and odd barcodes on a phone. Delete it (route, path, Conta link) when that check is no longer needed.

## Labels (QR label sheets)

`<PrintLabels labels={[{ code, productName, variantLabel?, lotCode?, expiresOn? }]} fileName? variant? />` from `components/labels/print-labels.tsx`: a button "Imprimir etiquetas" that opens a `ResponsiveOverlay` (sheet, "Etiquetas já usadas nesta folha" = skip-N, "Cópias de cada etiqueta", SVG preview of the first sheet), then "Gerar PDF". Lazy: the overlay, `lean-qr` (~4 kB gzip) and `jspdf` (~130 kB gzip) are chunks fetched on first open (QR at once for the preview, PDF writer in the background); the build fails if they reach `/entrar`. Max 2,000 labels per PDF. The last sheet chosen is kept in `localStorage` (`layout-memory.ts`).

- **Label**: QR `SS1:<code>` (`lib/qr-code.ts`, error correction exactly **Q**: the 11-character payload fits version 1, 21 modules; H would force version 2 and 16% smaller modules), quiet zone 4 modules inside the label and free of ink, the code in Courier-Bold grouped `7K3 QX9M` (one or two lines), product + variant wrapped/truncated with "…", then `Val. MM/AA · Lote X` (expiry kept whole before the lot). Text is measured with the PDF standard fonts' own widths (`lib/standard-font-metrics.ts`, checked against jsPDF, which rounds the real widths to 0.01 em: the margins absorb the difference), so what fits the preview fits the PDF; the SVG preview stretches each line to that width (`textLength`), since phones lack Helvetica/Courier. Characters outside WinAnsi are dropped (`printableText`). A label with an invalid code (`components/labels/unit-code.ts`: 7 alphabet characters whose check character matches the API's rule, Σ i·index(cᵢ) ≡ 0 mod 31; not prefixed `SS1:`) or an `expiresOn` that isn't `YYYY-MM-DD` blocks the overlay with a message instead of throwing. The code always prints; product lines, then the expiry, drop when the label is too short.
- **Drawing** (`lib/page-drawing.ts`): pages as data in mm (`fill` rects as one path, `text`, `line`). `lib/label-pdf.ts` writes them with jsPDF (A4 = jsPDF's `a4`, 595.28 × 841.89 pt; `PrintScaling: None`); `label-preview.tsx` draws the same data as SVG; tests rasterize it. jsPDF's optional `html2canvas`/`dompurify`/`canvg` are aliased to a stub in `vite.config.ts` (`lib/jspdf-unused-modules.ts`), or they'd be ~110 kB gzip of precached chunks.
- **Presets** (`label-layouts.ts`, positions = margin + index × pitch, reading order, skip-N on the first sheet only):
  - `pimaco-a4249` (default): 126 per A4, 26 × 15 mm, 7 × 18, left 8, top 13.5, pitch 28 × 15; module 0.5 mm.
  - `pimaco-a4251`: 65 per A4, 38.2 × 21.2 mm, 5 × 13, left 4.5, top 10.7, pitch 40.7 × 21.2 (Avery L7651-class sheets within 0.2 mm); module 0.6 mm.
  - `plain-a4-cut`: any A4 paper, 30 × 18 mm, 6 × 15 = 90, centred (15 / 13.5 mm), grey 0.1 mm cut lines; module 0.5 mm, 2.5 mm margin for scissors.
  - `thermal-40x25` (`offered: false`): one 40 × 25 mm label per page; module 0.625 mm = 5 dots at 203 dpi.
  - Pimaco numbers come from Pimaco's Word parameters (`editor.pimaco.com.br/documents/parametros/inkjet_a4/params_inkjet_a4_especiais_word_2007.doc`); the tests check each grid mirrors its margins on A4.
- **Adding a printer preset**: one entry in `LABEL_LAYOUTS` (page size = the label for roll printers, grid 1 × 1; module size a whole number of printer dots; `offered: true` to show it). The design tests (`label-design.test.ts`, `sheet-plan.test.ts`) fail if the code doesn't fit, text leaves the margin or anything enters a quiet zone; the round trip (`label-round-trip.repo.test.ts`) must read every label at 8 px/mm and at 2.5 px per module.
- **Getting it printed** (`pdf-delivery.ts`, two taps because share and new tabs need a fresh user gesture): phones with Web Share for files get "Compartilhar ou imprimir" (iPhone: AirPrint "Imprimir" and "Salvar em Arquivos" in the sheet; Android: a PDF viewer, Drive or a printer app) plus "Baixar PDF"; elsewhere "Abrir PDF" (new tab, the browser's viewer) plus "Baixar PDF". Not verified on real iPhone/Android here; a blob link opened from the installed iOS app may show a blank page, which is why phones share first.
- **Physical test** (from a real entry: Estoque › Entradas › the entry › "Imprimir etiquetas"; the old `/conta/etiquetas` page with made-up codes is gone): print at 100% ("Tamanho real", never "Ajustar à página"); on label sheets print once on plain paper and hold it over the sheet against the light; then read each label with "Testar leitor": it must show `SS1:` + the code. Try a label stuck on a bottle and on a cap.
- Tests: layout math and seeded properties (`label-layouts.test.ts`), text fitting, design (`label-design.test.ts`: margins, quiet zone, module size), sheets (`sheet-plan.test.ts`: skip-N, copies, pagination, quiet zones across neighbours and cut lines), PDF bytes (`lib/label-pdf.test.ts`: page count, MediaBox, one fill per QR, accents), EC level from the symbol's format bits (`lib/qr-code.test.ts`), round trip through the real zxing wasm including an ink blot only Q survives (`label-round-trip.repo.test.ts`, "wasm" project), the overlay with `FakePdfDelivery`.

### HTTPS on a phone

Browsers only give the camera to secure pages: `http://192.168.x.x:5173` gets "A câmera só funciona em conexão segura". With Tailscale on the computer and the phone:

1. `bun run dev` (or `bun run build && bun run preview`).
2. On the computer: `tailscale serve --bg 5173` (preview: `4173`). It prints `https://<machine>.<tailnet>.ts.net`, with a real certificate, reachable only from your tailnet.
3. Add that origin to `apps/api/.env` `ALLOWED_ORIGINS` (`https://<machine>.<tailnet>.ts.net`) and restart the API, or logins fail the CSRF check.
4. Open the URL on the phone (Tailscale app connected). `vite.config.ts` already allows `*.ts.net` hosts (`server.allowedHosts`, `preview.allowedHosts`). `tailscale serve reset` stops it.

Without Tailscale: a local CA (`mkcert`) and `vite --https` work too, but the phone must trust the CA (installing a profile on iOS), which is more steps. Service workers also need HTTPS, so the install and offline flow are tested the same way (on a preview build).

## Logging

- Structured console for debugging; plain text only for CLI output.

## Mobile first

Every screen is designed for a phone first, then adapted up. Two signals, from `src/hooks/use-device-traits.ts`:

- **Input device → controls.** `useCoarsePointer()` (`pointer: coarse`, phones and tablets): native `<select>`, action sheets, 44px touch targets.
- **Viewport width → overlays and layout.** `useCompactViewport()` (< `md`, 768px): bottom drawers. Navigation switches at `lg` (1024px, `TAB_BAR_VIEWPORT_QUERY`).

Building blocks (`src/components/`) — screens never use the raw primitives (`ui/dialog`, `alert-dialog`, `drawer`, `sheet`, `select`, `native-select`, `dropdown-menu`); oxlint blocks those imports outside these wrappers:

| Need               | Use                            | Phone / touch                                                | Desktop / mouse |
| ------------------ | ------------------------------ | ------------------------------------------------------------ | --------------- |
| Form or task panel | `ResponsiveOverlay`            | bottom drawer, closes with X or swipe down                   | centered dialog |
| Blocking flow      | `ResponsiveOverlay fullscreen` | full-screen modal (the only modal allowed on phones), X only | centered dialog |
| Pick one option    | `ResponsiveSelect`             | OS-native picker (`<select>`)                                | shadcn `Select` |
| Row/item actions   | `ActionMenu`                   | action sheet: big buttons + "Cancelar", X/swipe to close     | `DropdownMenu`  |

Rules:

- **Thumb reach.** Primary actions go at the bottom on phones: overlay `footer`, or a bottom bar on pages. Never only at the top.
- **Touch targets.** Buttons get `min-h-11`/`min-w-11` (44px) on touch screens from `button.tsx` itself — don't shrink them.
- **Navigation.** Below `lg`: bottom tab bar with only the 4–5 sections used all day, no overflow ("Mais") tab. From `lg` up: shadcn `Sidebar` with the same sections. Administration (company, users, roles, settings, password) lives under "Conta" (`/conta/...`). See "App shell" below.
- **Safe areas.** `index.html` has `viewport-fit=cover`; bottom-fixed UI uses `SAFE_AREA_BOTTOM` (`src/components/safe-area.ts`) so the home indicator never covers it.
- **Copy** is pt-BR ("Fechar", "Cancelar", "Conta").
- Keep `open` state and close/reset rules in the feature component or hook that owns the overlay.
- **Tests** pick the device with `FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: true })` (`src/testing/fake-media-queries.ts`) and cover both variants.
- **Real-device check.** Swipe-to-close uses real touch events (synthetic ones are ignored), so verify gestures on an actual phone: `bun run dev --host` and open the LAN URL.

## App shell and Conta

- **Sections are one config.** `config/navigation.ts` `NAV_SECTIONS`: `{ label (one pt-BR word), icon, path, permission? (one code, or a list = any of them), needsStore? }`. The tab bar (`components/layouts/tab-bar.tsx`, below `lg`) and the sidebar (`app-sidebar.tsx`, from `lg`) both render `visibleSections(NAV_SECTIONS, user.permissions)`; a section is selected on its own path and the paths below it (`isInSection`). Today: "Início", "Vendas", "Estoque", "Produtos" and "Conta" (5, the most the bar holds). "Vendas" needs `sales.create` or `sales.cancel` and a store (`needsStore`). "Estoque" has `needsStore`: shown to someone who reaches a store or holds `stores.manage` (`use-reaches-store.ts`, `GET /stores`), never by permission alone — a seller with a store needs no permission to see stock. Selected = `aria-current="page"` + pill behind the icon + heavier label.
- **The shell loads after login.** `AppShell` (and everything only it uses: `ui/sidebar`, `ui/tooltip`, tab bar) is its own chunk, fetched by `app/lazy-shell.tsx` only once `ProtectedRoute` has a user — an anonymous visit to `/` goes to `/entrar` without it — or as soon as `GuestRoute` sees a user (just logged in), in parallel with the next page's chunk. Never import `components/layouts/*` from the router, providers, `lib/` or auth screens; the build fails if it reaches `/entrar` (see "Bundle budget"). Not `React.lazy`/`Suspense` on purpose: once a Suspense fallback shows, React may hold the content back up to 300ms (`FALLBACK_THROTTLE_MS`), even when the chunk comes from the browser cache. While loading: the guard's `FullScreenLoading` (no jump); a failed chunk (old tab after a deploy) throws to `RouteError` ("Recarregue a página"). `GuestRoute` keeps that spinner up while its redirect loads the next page. Tests: `renderApp` imports the shell up front (pass `loadShell` to hold or fail it, `app/app-shell-loading.test.tsx`).
- `AppShell` is a layout route inside `ProtectedRoute` around `/`, `/vendas/**`, `/estoque/**`, `/produtos/**`, `/conta`, `/conta/usuarios`, `/conta/papeis`, `/conta/lojas`, `/conta/leitor`. Outside it: `/entrar`, `/criar-conta` and `/conta/senha` (forced change: no way around it; voluntary change: the same focused task, with "Cancelar" back to `redirectTo`). The page keeps its place in the tree when the viewport crosses `lg`, so it keeps its state.
- `components/layouts/page.tsx` `Page`: `h1`, browser title, optional back link and `primaryAction` (sticky above the tab bar below `lg`, next to the title from `lg`), and below `lg` the store switch (see "Current store"). Pages render inside the shell's `<main>`; they don't render their own.

## Current store

The store she is working in ("Loja: Natal"). **UX state, not security**: the API limits every read and write to her stores whatever is chosen. Kept on the device per user (`localStorage`, `stockshift:current-store:<user_id>`), never in the session; another user on the same phone starts without it.

- **API for screens** (`lib/current-store.tsx`): `const { store, stores, setStore } = useCurrentStore()`. `store`: the current `Store`, `null` only when she has no store in use (a seller without a store, an owner before the first one: screens act as without stores). `stores`: her stores in use (not archived), by name. `setStore(id)`: switch (ids outside `stores` are ignored). Only under the shell, which never renders a screen before the store is known; throws elsewhere (tests of a lone screen wrap it in `CurrentStoreProvider`). Sales read the current store from here.
- **Picker** (`components/current-store/`): `AppShell` renders `CurrentStoreGate` (keyed by user) around everything. It waits for `GET /stores` (the guard's spinner; offline → `FullScreenOffline`; a first load that fails → `FullScreenError` with "Tentar de novo"; a later failed refetch keeps the stores she had). The device's choice survives logout, login, reloads and reopening the app (the user's decision, 2026-12-10: ask only when none is remembered); the login code never touches it, so nothing of the current store is in the login's JS. With 2+ active stores and none remembered (or the remembered one archived / membership removed), `StoreChooserScreen` takes the whole screen ("Em qual loja você está?", one big button per store at thumb reach, "Sair"); the URL stays the page she asked for (so `redirectTo` survives login), which opens after the choice. One store: chosen silently and remembered (a second store created later doesn't ask). None: no picker. Owners reach every store, so they get it too. Resolution is `resolveCurrentStore` (pure).
- **Switch**: `StoreSwitcher` = label "Loja" + `ResponsiveSelect` named "Loja atual" (OS picker on touch, Select with a mouse), toast "Agora na loja Janduís". Below `lg` in the `Page` header (top row, beside the back link: never near bottom-pinned actions or the tab bar); from `lg` in the sidebar header under the company. Hidden with one store or none (`offersStoreSwitch`). The page stays; queries keyed by store refetch.
- **`GET /stores`** is one shared query (`lib/reachable-stores.ts`, `["stores", "list"]`, schema `storeSchema`): the gate, the navigation (`use-reaches-store.ts`) and inventory's `useStores()` share its cache entry. Inventory writes invalidate `["stores"]`, so archiving the current store or losing a membership shows the picker (or picks the only store left) right away.
- The shadcn `Sidebar` carries local fixes: no mobile Sheet mode (the tab bar covers phones), no `SidebarTrigger`, CSS variables without casts (`types/react-css-variables.d.ts`).
- **Conta** (`/conta`): profile (name, e-mail, company), "Administração" with "Usuários" (`users.manage`) and "Papéis" (`roles.manage`), "Alterar senha" (`redirectTo=/conta`), "Sair".
- **Overlay tasks** (shared): `hooks/use-overlay-task.ts` (one task at a time, unmounted after its close animation), `components/overlay-task/` (`OverlayTaskProps`, `PendingButton`, `DoneButton`).
- **Users and roles** live in one feature, `features/access` (the user form needs the role list; one feature avoids composing across features). Row actions use `ActionMenu`; on phones and desktop alike the list is rows, not a table (three columns from `md`, few enough for rows). Your own row only offers "Editar", with roles locked and the reason shown: the API refuses disabling, resetting or re-roling yourself. Edits send only changed fields (`userChanges`, `roleChanges`). Disable/enable doesn't ask; its toast offers "Desfazer" (`Notice.action`, only on quiet tones). Irreversible actions (new temporary password, delete role) confirm with focus on "Cancelar" (`ResponsiveOverlay initialFocus`).
- **Temporary passwords** (create user, new password) are shown once, in a step of the same overlay (`TemporaryPassword`): selectable, with a copy button that falls back to "select and copy" when the Clipboard API is missing (plain HTTP on a LAN address). Never in a toast, a log or the query cache: they live in the task component's state, the task unmounts when the overlay finishes closing (`onClosed`), and the mutations use `gcTime: 0` so TanStack drops their `data` too. Tests assert all three.
- **Permission labels**: `features/access/utils/permission-labels.ts` maps codes to pt-BR ("users.manage" → "Gerenciar usuários"); a code without a label shows as the code. Add the label with the API's new permission. The owner role (`system_key === "owner"`, never by name) is read-only ("Dono tem todas as permissões"); default roles (any `system_key`) can be edited, never deleted.
- **Errors** (`features/access/utils/describe-access-error.ts`): one status can mean several things (409: last owner, role in use, self-rule, duplicate…), so the API's English detail picks the pt-BR message by fragment, with a pt-BR fallback per status; duplicates and 422s land on their field. Keep the fragments in sync with `apps/api` (`identity/module/src/app/manage.rs`, `users.rs`, migration 0006).

## Estoque (inventory)

- `features/inventory`: Estoque home (`/estoque`), entry (`/estoque/entrada`), entries (`/estoque/entradas`, `/estoque/entradas/:id` with "Imprimir etiquetas"), unit (`/estoque/unidades/:code`), variant stock (`/estoque/variantes/:id`), batch write-off (`/estoque/baixa`), transfers (`/estoque/transferencias`, `/estoque/transferencias/nova`, `/estoque/transferencias/:id`), counts (`/estoque/contagens`, `/estoque/contagens/:id`), stores (`/conta/lojas`, `stores.manage`). Transferências and Contagens are links on the Estoque home, not tabs. Composed in `app/routes` with the catalog (barcode lookup, product search: `app/routes/inventory/catalog-lookup.ts`), access (the "Lojas" section of Editar usuário through `UsersScreen userEditExtra`) and the catalog's product page (`ProductDetailScreen renderVariantExtra` → `StorePrices`).
- **Types** are the generated DTOs (`types/api.ts`: `Store`, `Entry`, `UnitDetail`, `OverviewPage`, `Movement`…), response schemas in `api/schemas.ts`. Query keys `["stores", …]` and `["stock", …]`; every inventory write invalidates both (`api/use-inventory-mutation.ts`).
- **Store scope** is the API's: every read is limited to the stores she reaches (owners: all; others: their memberships), and a store she can't reach answers 404 like a missing one. The UI only mirrors it. Every store-scoped screen starts on the current store (see "Current store"; there is no per-screen store memory): the Estoque list, transfers and counts show the current store's, with "Natal" / "Todas as lojas" (`components/current-store/store-scope.tsx` + `use-store-scope.ts`, shared with Vendas; "Todas" kept in the URL as `?lojas=todas`; 2+ stores only) and "Loja: Natal" as text with one; the variant's stock shows the current store first; an entry, a batch write-off and a new transfer's origin start on it (`StorePicker` still lets the document pick another; a draft with lines or awaiting "Tentar de novo" keeps its own store, `startEntryIn` / `startTransferFrom`). The entry's and the transfer's routes key the screen by the current store, so switching reopens them on it (their drafts are saved); the write-off moves an empty list along itself and keeps one with labels. Owners aren't store members and the members list never shows them.
- **Unit codes**: one implementation, `components/labels/unit-code.ts` (the API's check, Σ i·index ≡ 0 mod 31). `components/labels/read-unit-label.ts` (shared with Vendas) only sorts what was read into ours (`SS1:` optional, any case, spaces ignored) / mistyped / someone else's QR; a mistyped code never reaches the API.
- **Idempotency**: an entry's key is born with the draft (`utils/entry-draft.ts`, saved in `localStorage` per user, so a reload or a call doesn't lose a half-typed order). After an unknown outcome (no answer, 5xx, unreadable body: `lib/outcome-unknown.ts`, kept out of `api-error-message.ts` so the login doesn't load it) the draft is locked to "Tentar de novo" with the same key; the API answers a used key with the entry it made (200, whatever the body). A definite 4xx frees the draft and makes a new key. Write-offs: one key per task, kept across an unknown outcome, renewed after success or a 4xx.
- **Transfers** (confirmed on arrival): "Nova transferência" picks the origin (her stores) and the destination (`GET /stock/transfer-destinations`: every active store, the origin left out; one choice = text), then labels are read like the batch write-off (`BatchUnitRow` says why a unit can't go; nothing is sent while one is marked). The draft (`utils/transfer-draft.ts`) is the entry draft's twin: per user in `localStorage`, key born with it, locked to "Tentar de novo" (same key) after an unknown outcome, new key after a 4xx. The list shows "A caminho" before "Concluídas" (two queries by `status`, each paged). The detail lists units by state (a caminho / recebidas / devolvidas à origem / perdidas). Only the destination's people (to_store in her `GET /stores`, plus `stock.manage`) get "Receber unidades" — one code per request, in order, each answer written into the transfer's cache so its line flips to "Recebida" while the camera stays open; a code not in the transfer or without an answer goes to "Leituras com problema" ("Tentar de novo" only when the outcome is unknown) — and "Concluir transferência" (with units in transit: "Voltam para a loja de origem" / "Foram perdidas"; focus on Cancelar; `missing` only sent when units are left). Complete and close have no key: a retry answered 409 "already completed/closed" counts as done (`alreadySettled`).
- **Counts**: "Contar estoque" counts the current store, straight away (counting another one = switching first); it looks up the store's open count first and opens it (one per store); a 409 naming the open count (`openCountId`, any id shape) leads there too. The scanner stays open; each read is one request, in order; a label read again in this session is said ("já foi lida"), not sent. Under the camera: the running tally from `CountProgress` and the last verdict (the scanner's `feedback` slot). Missing units are grouped by variant with counts, each group expandable to its labels; unexpected ones say why. "Encerrar contagem": missing → "Dar baixa" / "Manter", other-store units → "Trazer para esta loja" (only stores she reaches move), focus on Cancelar. A closed count reads as it closed, with the decision. Scans and receipts refetch stock when the scanner closes, not after every read.
- **In transit** counts in no store's stock: the overview and the variant's store label show "+N a caminho" for the destination (a store with only incoming units still shows in the split); the unit screen says "Em transferência para Janduís" and links to the transfer (from its last `transferred_out` movement, the unit DTO has no such field); history links entries, transfers and counts.
- **Expiry** is calendar days in America/Fortaleza (`src/utils/expiry.ts`, shared): expired = before today, "Vence em breve" = within 60 days, the entry warns under 30. Always in words ("Vencido em…", "Vence em 12 dias"), never color alone.
- **Errors** (`utils/describe-inventory-error.ts`): picked by the API's English detail; a write-off's or transfer's 409 (`unit X can't be written off|transferred: …`) or 404 (`unit X not found`) marks that unit in the list; a receipt's `unit X can't be received: it is not part of this transfer` lands on its line (`notInTransfer`); the destination's 403 names the store; archiving says what keeps the store open (units, open transfer, open count). Keep the fragments in sync with `apps/api/crates/inventory` (`module/src/app/error.rs`, `write_offs.rs`, `transfers.rs`, `counts.rs`, `domain/src/status.rs`, `lib.rs`) and migrations 0014, 0015, 0017; the tests quote them.
- **Limits** (the API's): store name 60, lot code 60, note 500, expiry 2000-01-01..2199-12-31, 100 lines per entry, 1..500 units per line, 200 units per write-off or transfer (and per receipt/scan request), 200 `variant_ids` per price query, 100 `product_ids` per product-stock query.
- **Tests**: `FakeInventoryApi` (`renderApp(url, { inventory })`, on the auth session, reading variants from `FakeCatalogApi`) reproduces the API's check order and exact details (`testing/fake-inventory-rules.ts` mirrors `crates/inventory/domain`, its check character written apart from the app's): permission first, then input, then store visibility; costs (`unit_cost_cents`, `cost_cents`) only with `costs.view` (`shownCost`; the fixture owner has it); idempotent replays; units with real check characters; per-store prices; members without owners. Its routes are split by document: `fake-inventory-stock.ts` (entries, units, views), `-product-stock.ts` (`/stock/products`; `requests` keep each query string, so tests read the ids a page asked for), `-write-offs.ts`, `-transfers.ts` (both sides read, only the destination receives/completes: 403 naming it; completed → 409; units left without `missing` → 422; return/lost settle at the origin with the API's movements) and `-counts.ts` (one open per store, 409 naming it; scans of any company unit, `other_store` for stores she can't see; lines live while open, recorded at closing; `bring_here` only for stores the closer reaches). `InventoryStore.takeUnits` is the API's `lock_units` + `explain` for every document (`lockUnits` alone for sales, which explain refusals later); in-transit units are visible to both sides of their open transfer and counted for the destination. Seeders `withTransfer({ id, from, to, codes, received?, completed? })` and `withCount({ id, store, scans? })` play the other side. `testing/inventory-fixtures.ts` has `inventorySession`, `openInventory` (Ana's current store is Natal unless `{ currentStore: "Janduís" | null }`; `null` = the picker shows with two stores), `rememberCurrentStore`, `typeInScanner`, `dayFromToday`, `sentKeys`, `preloadInventoryRoutes`. `/stock/products` honours `store_id` like the API (a store she can't reach counts zeros). `app/current-store-routes.test.tsx` covers the picker, the switch and each screen's default.

## Vendas (sales)

- `features/sales` (customers live in it: the sale's picker needs them, and features never import each other): sales list (`/vendas`), new sale (`/vendas/nova`), sale (`/vendas/:saleId`), customers (`/vendas/clientes`, `/vendas/clientes/novo`, `/vendas/clientes/:customerId`, `/vendas/clientes/:customerId/editar`), each a lazy chunk. Permissions (`lib/authorization.tsx`): `sales.create` sells and creates/edits/archives customers; `sales.cancel` cancels; reading sales and customers takes either (`SALES_READERS`, `RequirePermission permission={[…]}` = any of them); `costs.view` decides whether the API sends costs and profit at all (the web never computes profit: it shows `profit_cents` only when not `null`). Sales happen in the current store (`useCurrentStore`).
- **Types** are the generated DTOs (`Sale`, `SaleSummary`, `UnitForSale`, `Customer`, `CreateSaleRequest`…), schemas in `api/schemas.ts`. Query keys `["sales", …]` and `["customers", …]`; every sales write invalidates them plus the inventory's `["stock"]` and `["stores"]` (a sale moves units: `api/use-sales-mutation.ts`).
- **Nova venda** (`components/new-sale-screen.tsx`), for one hand at the counter: bottom-pinned "Ler etiquetas" + "Finalizar venda" (only "Tentar de novo" while locked). The scanner stays open; each label read is one `GET /sales/units/{code}?store_id=` (`hooks/use-sale-scans.ts`, in order, one at a time); a sellable unit becomes a line at the store's price; a refused one (`refusal`: sold, written off, other store, in transit, expired on…) is said in words under the camera and listed on the page ("Não entraram na venda") until the same label gets in; a label already in the sale (or being looked up) is said ("já está na venda"), not sent; a mistyped one never reaches the API. Under the camera: "N unidades · R$ subtotal" and the last verdict. Then "Cliente" (optional), "Desconto" (R$ or %, on the total only), the totals and "Pagamento".
- **Money** (`utils/sale-money.ts`): integer cents and basis points only; a percent discount is `(subtotal × bp + 5000) / 10000` like the API (a property test checks it against the fake's own arithmetic). The client never sends prices: `POST /sales` gets codes, the discount (`{cents}` / `{percent}`, `null` when none) and payments; the server prices again. A 422 "payments add up to X but the total is Y" means a store price changed since the scan: the message says the new total and the lines' prices are read again.
- **Payments** (`components/payment-rows-field.tsx`, shared with the cancellation's refunds): one row covering the total by default (a method picker, Pix first); "Dividir pagamento" gives each method an amount, says "Falta R$ X" / "R$ X a mais" / "Valores fecham o total" and offers "Completar com <forma>"; rows must close the total exactly; a total of 0 sends none ("Nada a receber"). Methods are one list (`utils/payment-methods.ts`) with `offered`: "Fiado" is listed but not offered (the API refuses it until installments); offering it later = the flag plus a `PaymentRow` variant with its installments (`utils/sale-money.ts`).
- **Draft** (`utils/sale-draft.ts`, `hooks/use-sale-draft.ts`): the transfer draft's twin, per user in `localStorage` (`stockshift:sale-draft:<user_id>`): lines (code, variant, lot, price; never the cost), discount, payments, customer, the idempotency key born with it, `uncertain`. After an unknown outcome (`outcomeUnknown`) it locks to "Tentar de novo" with the same key (nothing editable; the same body goes again; the API answers a used key with its sale, 200); a definite 4xx makes a new key (a 409 names the unit: "A unidade X já foi vendida. Tire-a da venda…"). A draft with nothing read follows the current store (the route keys the screen by it); one with lines keeps its store. Success: toast "Venda finalizada: R$ X" and the sale's page, whose bottom action is "Nova venda".
- **Customer of the sale** (`components/customer-picker-overlay.tsx`): one overlay whose content swaps between search (name or phone, debounced) and "Cadastrar cliente" (prefilled with what was searched); a phone another customer has shows on the field with "Buscar pelo telefone", which goes back to the search by that phone.
- **Sale page**: cancelled first ("Venda cancelada", when, who, reason, "Devolvido"), then store, seller, customer (link), lines (code, lot · expiry, price, "Voltou ao estoque"), subtotal/discount/total, payments, cost and profit (or "Prejuízo") only when sent, and a "Recibo" placeholder (PDF and WhatsApp text are the next slice: build them there). "Cancelar venda" (`sales.cancel`, completed sales): an overlay saying how many units go back to which store and how much to give back (`received` = payments but fiado, like `sales_received_cents`); refunds start as the payments were, edited with the same rows, and must add up to it; optional reason (500); focus starts on "Manter venda". Cancel has no key: after a lost answer, a retry answered "sale X is already cancelled" counts as done.
- **Lists**: sales of the current store, newest first, "Todas as lojas" with 2+ stores (`StoreScope`), 30 per page; a row says when, customer · (store) · seller, the total and the units or "Cancelada" (in words, plus a strike-through). "Clientes" is a link on the Vendas page, not a tab. A customer's page lists their purchases in every store she reaches (`GET /sales?customer_id=`).
- **Customers**: company-wide; name 1..120, phone optional (any Brazilian writing: `utils/phone.ts` mirrors `sales_domain::Phone`, shown as "(84) 99876-5432", stored as digits); one per phone (archived ones too). Edits send only what changed (`customerChanges`; an erased phone goes blank = removed). Archive/unarchive don't ask; the toast offers "Desfazer". Archived customers are listed under "Arquivados" and can't be picked for a sale (the API's 409 says so).
- **Errors** (`utils/describe-sales-error.ts`): by the API's English detail (`unit X can't be sold: why`, `unit X not found`, `payments add up to…`, `refunds add up to…`, `discount of … is more than the subtotal…`, `sale X is already cancelled`, `customer X is archived…`, `phone X already belongs to another customer…`, archived store on cancel, fiado). Keep the fragments in sync with `apps/api/crates/sales` (`module/src/app/error.rs`, `domain/src/lib.rs`), inventory's selling refusals (`domain/src/status.rs`, `app/selling.rs`) and migrations 0014, 0021, 0022; the tests quote them.
- **Inventory agrees**: the unit page links a sale's movements ("Ver venda"); sold units read "Vendida".
- **Tests**: `FakeSalesApi` (`renderApp(url, { sales })`, an empty one by default, on the auth session and `FakeInventoryApi`'s units and clock): `testing/fake-sales-api.ts` (session, failures, holds), `-sales.ts` (unit lookup, sell, list, read, cancel) and `-customers.ts`, rules in `fake-sales-rules.ts` written apart from the app's (phone, payments, discount). Check order of `POST /sales`: permission → body → discount shape → codes → payment rows → fiado → note → replay by key → store → units (404 / unlockable 409) → customer 404 → discount over subtotal → payments mismatch → key reused → archived customer → first refused unit in code order. Selling moves units to `sold` (movement `sold`, reference `sale`), cancelling back to `in_stock` (`returned`). Seeders `withCustomer({ id?, name, phone?, archived? })`, `withSale({ id?, store, codes, payments?, customerId?, discountCents? })`, `withPageSize`. `testing/sales-fixtures.ts`: `salesSession({ seller? | permissions? })` (owner with every permission, or a seller in Natal with `sales.create`), `openSales`, `preloadSalesRoutes`, `saleKeys`, `spaced` (accessible names with prices). Route tests: `app/sales-new-sale-routes.test.tsx` (scan, refusals, discount, split, draft/unknown outcome, new key after a 4xx, price change), `sales-routes.test.tsx` (list, detail, profit hidden from sellers, cancel and its refund sum, lost-answer cancel), `sales-customers-routes.test.tsx`, `sales-navigation.test.tsx`; `app/inventory-cost-hiding-routes.test.tsx` checks a seller sees no cost on the unit and entry pages.

## Produtos (catalog)

- `features/catalog`: list, detail, form, brands and categories (`/produtos`, `/produtos/novo`, `/produtos/:id`, `/produtos/:id/editar`, `/produtos/marcas`, `/produtos/categorias`, each a lazy chunk). Reading needs a session; every write needs `catalog.manage` (`useCanManageCatalog`, routes `/novo` and `/editar` behind `RequirePermission`).
- **List row** (`product-row.tsx`, one link): photo; name (≤ 2 lines); "Natura · Perfume Masculino" (brand · `categoryPhrase`: parent + subcategory, or the subcategory alone when it already starts with the parent's name ignoring case and accents; truncated); "N variações" (> 1) and "Arquivado" as quiet text. Right, tabular: the price (range), and under it the stock line from inventory through `ProductList renderStock` (composed in `app/routes/catalog/products.tsx`): `ProductStockLine` asks `GET /stock/products?store_id=<current store>` once per loaded page (every row of a page shares the query `["stock", "products", storeId, pageIds]`; a switch asks again), shows the current store's "12 un. · 3 lotes" / "1 un. · 1 lote" / "Sem estoque" (muted, in words), a small skeleton while loading, and nothing when it fails or when she has no current store (no request).
- **Types** are the generated DTOs (`types/api.ts` aliases: `Product`, `Variant`, `BarcodeMatch`, `NewVariantRequest`…; `ProductFilters` derives from `operations["list_products"]` in `api/get-products.ts`). openapi.json marks nullable fields optional; the API always sends them, so the response schemas (`api/schemas.ts`) require them (`.nullable()`) and code may test `=== null` on parsed data. Request bodies follow the API: PATCH fields absent = keep, `null` = clear.
- **Limits** (the API's, `crates/catalog/domain`): product name 120, brand/category/tag/label 60 (`MAX_CATALOG_NAME_LENGTH`, `MAX_TAG_LENGTH`, `MAX_LABEL_LENGTH`), description 2,000, 20 tags, weight 1..1,000,000 g, 50 variants per creation (the form stops "Adicionar variação" at 50), photos ≤ 5 MB (413), ≤ 20,000 px per side, 8 per product (9th → 409).
- **Money** (`utils/money.ts`): integer cents end to end, never a float. `parseBrlToCents` reads "39,90", "39.9", "1.234,56", "R$ 39,90" by string surgery (a lone dot + 3 digits is thousands); `formatBrl` is Intl's "R$ 39,90" (no-break space); `formatPriceRange` keeps "a" with the first price (no-break space), so a narrow column breaks "R$ 69,90 a" / "R$ 159,90" (the list row's price is `w-min` below `md`). `MoneyInput` keeps the typed text, `inputMode="decimal"`, tidies on blur; the form converts on submit.
- **GTIN**: `src/utils/gtin.ts` is the app's only implementation (scanner, manual entry, product form): `gtinProblem`, `isValidGtin`, `normalizeBarcode`, `gtin14`. Identity is GTIN-14 like the API's: a 12-digit UPC-A and its 13-digit EAN spelling are one barcode (form duplicates, duplicate-409 placement); the API returns barcodes in the spelling saved, sorted. pt-BR messages live in `product-form.ts`; checked on blur.
- **Variations vs características**: a simple product is one variant with `label: null` and the UI says nothing about variations; the checkbox "Este produto tem variações" turns price/weight/barcodes into named variations (labels required, distinct). Características are tags (chips) for filtering.
- **Saving an edit** is several calls; `utils/product-save-plan.ts` decides their order from a fresh `GET` each save (labelled edits → new variants → archives → label-clearing edits; photo deletes → uploads → one reorder), `hooks/use-save-product.ts` runs it and writes created and reused ids back into the form, so "Salvar" after a partial failure only does what's left. Photos of a new product upload after its POST. The API refuses, at every step, 2+ active variants with one unlabelled (an add carries only the new variant: "label the existing variant first", 422), so the existing variant is labelled before the add; when she removed the unlabelled row (or went back to simple with a new row), the removed variant takes the new row's values by PATCH instead of create + archive (`variantToReuse`). Barcodes compare in any order.
- **Photos**: camera (`capture="environment"`, touch only) or gallery; type checked here; compressed once on the phone (`utils/prepare-photo.ts`): decoded upright (`createImageBitmap`, `imageOrientation: "from-image"`), re-encoded as JPEG at most 2048 px on the longest side, quality stepping 0.85 → 0.77 → 0.69 → 0.6 until ≤ 900 KB, then scaled down by 0.8 at 0.6 (not below 640 px); only a JPEG already ≤ 900 KB and ≤ 2048 px goes untouched (re-encoding drops EXIF/GPS); when the browser can't decode, the original goes if ≤ 5 MB. The same file is read and uploaded. jsdom has no canvas: tests inject the decoder (`PhotoDecoder`, `FakeDecoder`). `<img>` from `env.apiUrl + photo.url` with width/height.
- **Reading the photo** ("Novo produto" only, `hooks/use-photo-reading.ts`): the first photo of each pick goes to `POST /catalog/photo-readings` (`api/read-photo.ts`) when a readable field is still empty (name, brand, category, características, description, and the only variant row's label and first barcode; `utils/photo-reading-fill.ts`). One reading at a time; the thumbnail and the form stay usable. The answer fills only the fields empty at that moment (`getValues()` then), never one she typed, even during the reading. The size becomes the only row's label and turns on "Este produto tem variações" (one labelled variation; the API accepts it). Weight and price are never filled. Each filled field gets "Lido da foto, confira." (`uncertain` ones: "Lido da foto, mas pode estar errado. Confira.", heavier), through `FormField note` (in `aria-describedby`) and `PhotoHintsProvider`; a hint goes when she edits its field (RHF's watch `type === "change"` only for her input, `setValue` sends none). An unregistered brand: "Na foto: Eudora (marca não cadastrada)" under Marca. The line under the photos (`<output aria-live="polite">`): "Lendo a foto…", "Não consegui ler a foto. Preencha à mão." (502, network, 415…), "Muitas fotos lidas nesta hora…" (429). A 503 with the detail `photo reading is not configured` turns the feature off silently for the page (no request after it); any other 503 is the quiet line. No toasts. Tests: `FakeCatalogApi.photoReader` (`testing/fake-photo-reader.ts`: 503 not configured until `answer({...})`, the API's 422/413/415 checks; `failWith("photoReading", …)` for 429/502, `hold` for in-flight), routes in `app/catalog-photo-reading-routes.test.tsx` on both devices.
- **Errors** (`utils/describe-catalog-error.ts`): by call site and status first (DELETE 409 = in use, archive-variant 409 = last variant, unarchive-variant 409/422 = label rules, upload 409 = 8 photos, 413 = over 5 MB), then the API's English detail picks the case, matched **at the start** of the detail (the API quotes what she typed: `name "Kit label" is invalid: …`). Details name values, not variant indexes, so `place-save-error.ts` finds the row by the quoted label, the `got N` number or the barcode (as GTIN-14); a duplicate barcode is looked up (`GET /catalog/barcodes/{code}`) to name the product that has it (or "outra variação deste produto"). Keep the patterns in sync with `apps/api/crates/catalog` (`module/src/app/error.rs`, domain `text.rs`, `gtin.rs`, `variants.rs`, `tags.rs`, `photo.rs`); the unit tests quote those details.
- **Scanner**: each barcode field has "Escanear código de barras" (`components/barcode-scan.tsx`: one `ScanOnce` per form, aimed at the field whose button was pressed, through the `RenderScanButton` slot of `barcode-list.tsx`); formats `ean_13`, `ean_8`, `upc_a` (no QR), the first code fills the field and the scanner closes. It renders outside the `<form>`: React bubbles the scanner's "Usar código" submit through its portal. The list has the same button next to the search (`scan-to-find.tsx`): `GET /catalog/barcodes/{code}` opens the product; a 404 shows a toast with "Cadastrar produto" (`catalog.manage` only) → `/produtos/novo?codigo=…` prefilled. Route tests drive it through "Digitar código" (jsdom has no camera).

## Interface rules

Distilled from Apple's design-review practice and translated to this web app. Rules marked **enforced** fail the checks when broken; the rest are on review.

### Accessibility

- **Contrast (enforced).** Text on its background is at least 4.5:1 (WCAG AA) in light and dark mode. `src/theme-contrast.repo.test.ts` computes every text/background token pair from `index.css`; a new pair used for text gets a line there. Text colors come from tokens, never picked by hand. Inline links use `text-link` (not `text-primary`, which is unreadable on the dark background).
- **Text size.** Body text is 16px on phones (`text-base`). Nothing people need to read goes below 12px (`text-xs`), and small text never uses light or thin weights.
- **Field font size (enforced).** Form fields are 16px on touch screens (`pointer-coarse:text-base`, or small text only behind `pointer-fine:`), or iPhone Safari zooms the page on focus. `src/components/ui/field-font-size.repo.test.tsx` checks every field primitive in `ui/` (including variant forms like `md:text-sm`, which hit touch tablets) and fails when a new one isn't listed. Inputs and input groups are 44px tall on touch screens.
- **Labels (enforced).** `Label` doesn't compile without `htmlFor`; `FormField` (`components/form/form-field.tsx`) wires label, control, description and error for react-hook-form.
- **Touch targets.** 44px (from `button.tsx`), plus at least 8px (`gap-2`) between neighbouring targets so a thumb doesn't hit the wrong one.
- **Icon-only buttons (enforced).** `Button` and `InputGroupButton` with an `icon*` size don't compile without `aria-label`.
- **Color is never the only signal.** Status also gets text or an icon (an expired batch shows "Vencido", not just red).
- **Motion is optional.** Respect `prefers-reduced-motion` (`motion-safe:` / `motion-reduce:`); an animation never carries meaning alone. One easing curve, `ease-fluid` (token in `index.css`); at most one entrance per screen (fade + 8px rise, 500ms).
- **Zoom.** Layouts survive the browser's font-size setting and 200% zoom: no fixed heights on containers that hold text.

### Navigation

- Tabs navigate between sections; they never perform an action (no "Novo" tab). Actions live on the screen.
- A tab is never disabled or hidden by state. A section the user has no permission for is simply not in the list.
- Every tab has an icon and a one-word pt-BR label ("Estoque", "Vendas"). The selected tab differs by more than color (filled icon or heavier label).
- No overflow tab (Apple's guidelines advise against it). The bar holds only the 4–5 sections people use all day; administration (company, users, roles, settings, password) lives under a "Conta" tab/area.

### Overlays

- One overlay at a time. Never open a drawer from a drawer: replace its content or navigate.
- Every overlay has a way out besides its main button (X, swipe, "Cancelar").
- One short task per overlay. Longer flows are pages or `fullscreen`.

### Interaction

- **Something shows up at once.** Skeletons while lists load; a button shows its pending state during its mutation; the rest of the screen stays usable. Show real progress when it's known (imports).
- **Feedback in place.** Inline messages and toasts, not blocking dialogs.
- **Confirm only what can't be undone.** A destructive, irreversible action asks, with "Cancelar" as the safe choice. Reversible actions don't ask; they offer "Desfazer" in the toast.
- **Validate as people type**, after they first leave the field (react-hook-form `mode: "onTouched"`), with the message next to the field.
- **Choices over typing.** Pickers, steppers and barcode scanning before free text. Use the right `inputMode` and `autoComplete` (`inputMode="numeric"` for quantities, `autoComplete="current-password"` on login). Never prefill a password.

### Writing (pt-BR)

- Buttons say what happens: "Salvar produto", "Transferir", never "Enviar" or "OK".
- An action keeps its verb through the flow: "Transferir" leads to "Transferência criada", not "Movimentação registrada".
- Sentence case everywhere: "Novo produto", not "Novo Produto".
- Errors say what went wrong and how to fix it, without apologizing: "Quantidade maior que o saldo (12 un.). Reduza a quantidade ou escolha outro lote."
- Empty states invite the next step: "Nenhum produto ainda" with a "Cadastrar produto" button.
- Words from the user's world, not the system's: "Empresa", "Depósito", "Lote"; never "tenant", "ID", "payload".

### Reviewing a screen

Go through five passes, in this order, and report findings per pass:

1. **Accessibility**, the rules above. Any failure blocks the screen.
2. **Conventions**: the Mobile first table and the Navigation and Overlays rules.
3. **Visual**: tokens only, clear hierarchy, the accent color spent on one thing per screen. Ask what could be removed without loss.
4. **Interaction**: loading, feedback, confirmation, validation.
5. **Writing**: the rules above.

Then check it on a real phone (`bun run dev --host`).
