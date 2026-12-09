// Service worker policy (CLAUDE.md "PWA"). vite-plugin-pwa generates the
// worker with Workbox from these options; `pwa.test.ts` runs Workbox's own
// matching rules against them, so a change that lets the worker answer or
// cache `/api` fails the tests.
import type { Plugin } from "vite"
import type { VitePWAOptions } from "vite-plugin-pwa"

/**
 * Same-origin prefix of the API (`VITE_APP_API_URL`, default `/api`).
 * Authenticated, per-user data: the worker never answers or caches it.
 */
export const DEFAULT_API_BASE = "/api"

/**
 * Hashed WebAssembly assets (the zxing barcode decoder, ~950 kB). Kept out of
 * the precache so phones with a native `BarcodeDetector` never download it;
 * cached on first use instead, so an iPhone scans offline afterwards.
 */
export function isDecoderWasm({
  url,
  sameOrigin,
}: {
  url: URL
  sameOrigin: boolean
}): boolean {
  // Workbox copies this function's source into sw.js: keep it self-contained.
  return sameOrigin && /^\/assets\/[^/]+\.wasm$/.test(url.pathname)
}

const PRECACHED_FILES = "**/*.{js,css,html,svg,png,webmanifest,woff2}"

/** Matches `path` and everything below it: `/api`, `/api/`, `/api/auth/me`. */
export function pathPrefixPattern(path: string): RegExp {
  const escaped = path
    .replace(/\/$/, "")
    .replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`^${escaped}(?:[/?#]|$)`)
}

/**
 * vite-plugin-pwa options: precached app shell, SPA fallback that leaves the
 * API alone, no runtime caching of anything but the decoder, and an update
 * that waits for the user ("Atualizar"), never a reload mid-task.
 *
 * @example VitePWA(pwaOptions({ apiBase: "/api" }))
 */
export function pwaOptions({ apiBase }: { apiBase: string }) {
  return {
    strategies: "generateSW",
    // The app registers the worker itself (src/lib/service-worker.ts), after
    // load and only in production builds; the manifest is a static file.
    registerType: "prompt",
    injectRegister: false,
    manifest: false,
    workbox: {
      globPatterns: [PRECACHED_FILES],
      // Navigations get the precached shell (offline too); the app then
      // shows its own pt-BR "Sem conexão" screen instead of a browser error.
      navigateFallback: "/index.html",
      navigateFallbackDenylist: [pathPrefixPattern(apiBase)],
      cleanupOutdatedCaches: true,
      // A new version waits until the user presses "Atualizar".
      skipWaiting: false,
      clientsClaim: false,
      runtimeCaching: [
        {
          urlPattern: isDecoderWasm,
          handler: "CacheFirst",
          options: {
            cacheName: "barcode-decoder",
            expiration: { maxEntries: 2 },
          },
        },
      ],
    },
  } satisfies Partial<VitePWAOptions>
}

/** Where the built worker lives (and what `lib/service-worker.ts` registers). */
export const SERVICE_WORKER_PATH = "/sw.js"

/**
 * What the dev server answers at `/sw.js`: a worker that deletes the caches,
 * unregisters itself and reloads its pages. A preview build tested on the
 * same origin (localhost:5173, the `*.ts.net` address) leaves its worker
 * behind; without this, dev would keep showing that old precached build.
 */
export const DEV_WORKER_RESET = `
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key)
    await self.registration.unregister()
    const pages = await self.clients.matchAll({ type: "window" })
    for (const page of pages) page.navigate(page.url)
  })())
})
`

/**
 * Dev-only Vite plugin serving `DEV_WORKER_RESET` at `/sw.js` (the browser
 * checks that URL for updates on every navigation).
 *
 * @example plugins: [devWorkerReset()]
 */
export function devWorkerReset(): Plugin {
  return {
    name: "dev-worker-reset",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(SERVICE_WORKER_PATH, (_request, response) =>
        sendDevWorkerReset(response)
      )
    },
  }
}

type ScriptResponse = {
  setHeader(name: string, value: string): unknown
  end(body: string): unknown
}

/** @example sendDevWorkerReset(response) // in a connect middleware */
export function sendDevWorkerReset(response: ScriptResponse): void {
  response.setHeader("Content-Type", "text/javascript")
  response.setHeader("Cache-Control", "no-cache")
  response.end(DEV_WORKER_RESET)
}
