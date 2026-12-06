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
  lib/                   # preconfigured libs: api-client, react-query, auth, authorization
  stores/                # global zustand stores
  testing/               # test-utils, MSW handlers, data generators
  types/                 # shared types; api.ts mirrors the Rust DTOs
  utils/                 # shared pure functions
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

- `lib/api-client.ts` is the only HTTP client: base URL from `env`, credentials, unwraps the body, error toast, redirect to login on 401.
- One file per endpoint, named after the action (`get-products.ts`, `create-product.ts`, `delete-product.ts`), containing:
  - zod input schema + `z.infer` type (the form reuses this schema);
  - fetcher with an explicit `Promise<...>` return type;
  - queries: `getXQueryOptions()` — the single source of the query key, reused by hook, loader, prefetch and invalidation — plus `useX({ queryConfig })`;
  - mutations: `useX({ mutationConfig })`, invalidating keys from the matching `get*QueryOptions` before calling the caller's `onSuccess`.
- Hierarchical query keys: `['products']`, `['products', { page }]`, `['products', id]`.
- Entity and response types live in `types/api.ts`, kept in sync with the Rust DTOs.

### State

| Kind      | Tool                                  | Where                                  |
| --------- | ------------------------------------- | -------------------------------------- |
| Component | `useState` / `useReducer`             | colocated; lift only when needed       |
| Global    | zustand                               | `src/stores/` — only if truly app-wide |
| Server    | TanStack Query                        | `features/*/api/`                      |
| Form      | react-hook-form + zod (shadcn `Form`) | schema imported from the endpoint file |
| URL       | router params / search params         | filters, pagination, selected ids      |

### Routing, auth, errors

- Every route has `path` and `getHref()` in `config/paths.ts`. Never hard-code URLs.
- Routes are lazy-loaded in `app/router.tsx`. `clientLoader` only warms the cache (`queryClient.fetchQuery(getXQueryOptions())`); components still read through `useX`.
- `lib/auth.tsx`: current user, login/logout, `ProtectedRoute`. `lib/authorization.tsx`: `<Authorization allowedRoles>` (RBAC) or `policyCheck` (PBAC). Client checks are UX only — the Rust API enforces.
- Error boundaries at three levels: app (`provider.tsx`), route (`ErrorBoundary` export), and section (wrap independent widgets so one failure doesn't break the page).
- `config/env.ts` validates `VITE_APP_*` variables with zod and fails fast listing the missing keys.

## shadcn/ui Components

All components live in `src/components/ui/`. **Always use them** to build screens — don't recreate buttons, inputs, modals, cards, etc. Check the list before building any UI.

Do **not** add utility classes that override the component's built-in styling — no custom colors, typography, border radius, spacing, or shadows. The design system already handles these. Only use layout/positioning classes (flex, grid, gap, width, height, padding, margin) to compose components into screens.

Project setup (`components.json`): style `base-luma`, base **Base UI** (custom triggers use `render`, not `asChild`), icons **Hugeicons** (`@hugeicons/react`), `cn` from the `cn` package. Add components with `bunx --bun shadcn@latest add <name>` and follow the `shadcn` skill in `.claude/skills/`.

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
- Every new function gets a test. Bug fixes get a regression test.
- Mock external I/O with named classes, not inline stubs.
- Tests must be F.I.R.S.T.
- Flaky tests: never skip, add sleeps, or retry until green. Find the root cause; if you can't, delete the test and say why in the commit message.
- A failing check means fixing the code, never the check. After 3 failed fix rounds, stop and ask the user with what was tried.

## Dependencies

- Inject via constructor/parameter, not global/import.
- Wrap third-party libs behind a thin interface owned by this project.

## Formatting

- `bun run format` (oxfmt, Prettier-compatible; config in `.oxfmtrc.json`). Formats TS/TSX/JS, JSON, CSS and Markdown, sorts Tailwind classes in `className`, `cn()` and `cva()`, and sorts imports (Node built-ins → packages → `@/` internal → relative, alphabetical, blank line between groups). Don't discuss style.

## Checks

- `bun run check` = `typecheck` (`tsc -b`, TypeScript 7) + `lint` (oxlint `--type-aware --deny-warnings`) + `format:check` + `test` + `build`.
- `scripts/check.sh` runs it from any shell. The Claude Code hook `.claude/hooks/guard-commit.sh` runs it before every `git commit` Claude makes with changes under `apps/web` and blocks the commit on failure. Commits typed by hand bypass the hook — run `scripts/check.sh` yourself.
- Commits that change `lint/`, `.oxlintrc.json`, `tsconfig*.json`, `.oxfmtrc.json`, `scripts/`, the `scripts` block of `package.json`, or modify/delete an existing test need the user's approval (the hook asks).
- Typecheck must be `tsc -b`: the root `tsconfig.json` has `"files": []`, so `tsc --noEmit` checks nothing and passes on type errors.
- Linter is oxlint, not ESLint: typescript-eslint doesn't support TS 7. Type-aware rules come from `oxlint-tsgolint` (built on typescript-go).

## Logging

- Structured console for debugging; plain text only for CLI output.

## Responsive overlays

Use `ResponsiveOverlay` from `src/components/responsive-overlay/responsive-overlay.tsx` for form/task overlays. It renders a centered `Dialog` on desktop and a swipeable bottom `Drawer` on mobile; keep `open` state and close/reset rules in the feature component or hook that owns the overlay (e.g. `useDisclosure`).
