import { beforeAll, describe, expect, it } from "vitest"
import { NavigationRoute, RegExpRoute, Route } from "workbox-routing"

import {
  DEFAULT_API_BASE,
  devWorkerReset,
  pathPrefixPattern,
  pwaOptions,
  sendDevWorkerReset,
  SERVICE_WORKER_PATH,
} from "./pwa.ts"

// Guard test for the service worker policy (build/pwa.ts): runs Workbox's
// own route matching (the code the generated sw.js uses) against API
// requests. If the worker would ever answer or cache `/api`, this fails.

type Mode = "navigate" | "cors" | "same-origin"

// The worker's own origin (jsdom's page). API calls are same-origin, and
// Workbox matches a RegExp anywhere in a same-origin URL but only from the
// start of a cross-origin one: a foreign origin here would hide a bad route.
const ORIGIN = new URL(String(Reflect.get(globalThis, "location"))).origin
const options = pwaOptions({ apiBase: DEFAULT_API_BASE })
const { workbox } = options

const API_URLS = [
  "/api",
  "/api/",
  "/api/auth/me",
  "/api/auth/login",
  "/api/products?page=2",
  "/api?x=1",
  "/api/assets/fake.wasm", // even one that looks like a cached asset
]

const APP_URLS = ["/", "/entrar", "/conta/leitor", "/apiario", "/conta/api"]

beforeAll(() => {
  // Workbox's development logger is noisy in tests.
  Object.assign(globalThis, { __WB_DISABLE_DEV_LOGS: true })
})

/** What a browser hands the worker's router for `path`. */
function requestFor(path: string, mode: Mode, method = "GET") {
  const url = new URL(path, ORIGIN)
  const request = new Request(url, { method })
  Object.defineProperty(request, "mode", { value: mode })
  return { url, request, sameOrigin: true }
}

function noHandler(): Promise<Response> {
  return Promise.reject(new Error("routes are matched, never handled, here"))
}

/** The runtime routes generateSW registers from `runtimeCaching`. */
function runtimeRoutes(): Route[] {
  return workbox.runtimeCaching.map(({ urlPattern }) => {
    if (urlPattern instanceof RegExp) {
      return new RegExpRoute(urlPattern, noHandler)
    }
    if (typeof urlPattern === "function") {
      return new Route(urlPattern, noHandler)
    }
    throw new Error(
      `pwa.test: urlPattern ${String(urlPattern)} is neither a RegExp nor a function; teach this test how Workbox matches it`
    )
  })
}

const navigationRoute = () =>
  new NavigationRoute(noHandler, {
    denylist: workbox.navigateFallbackDenylist,
  })

function matches(route: Route, path: string, mode: Mode) {
  const request = requestFor(path, mode)
  return Boolean(route.match({ ...request, event: new Event("fetch") }))
}

describe("service worker and the API", () => {
  it.each(API_URLS)("never serves the app shell for a visit to %s", (path) => {
    expect(matches(navigationRoute(), path, "navigate")).toBe(false)
  })

  it.each(API_URLS)("never caches %s at runtime", (path) => {
    for (const route of runtimeRoutes()) {
      for (const mode of ["cors", "same-origin", "navigate"] as const) {
        expect(matches(route, path, mode), `${path} (${mode})`).toBe(false)
      }
    }
  })

  it("precaches only built static files (the API is never a file in dist)", () => {
    expect(workbox.globPatterns).toEqual([
      "**/*.{js,css,html,svg,png,webmanifest,woff2}",
    ])
  })
})

describe("service worker for the app", () => {
  it.each(APP_URLS)("serves the app shell for a visit to %s", (path) => {
    expect(matches(navigationRoute(), path, "navigate")).toBe(true)
  })

  it("falls back to the precached index.html offline", () => {
    expect(workbox.navigateFallback).toBe("/index.html")
  })

  it("caches the barcode decoder's wasm after first use", () => {
    const [decoder] = runtimeRoutes()
    expect(runtimeRoutes()).toHaveLength(1)

    expect(
      matches(decoder, "/assets/zxing_reader-Ab12.wasm", "same-origin")
    ).toBe(true)
    expect(matches(decoder, "/assets/index-Ab12.js", "same-origin")).toBe(false)
  })

  it("waits for the user before activating a new version", () => {
    expect(workbox.skipWaiting).toBe(false)
    expect(workbox.clientsClaim).toBe(false)
    expect(options.registerType).toBe("prompt")
    expect(options.injectRegister).toBe(false)
  })
})

describe("pathPrefixPattern", () => {
  it("follows a configured API base, with or without a trailing slash", () => {
    for (const base of ["/backend", "/backend/"]) {
      const pattern = pathPrefixPattern(base)
      expect(pattern.test("/backend/x")).toBe(true)
      expect(pattern.test("/backend")).toBe(true)
      expect(pattern.test("/backendy")).toBe(false)
    }
  })
})

describe("dev server and a worker left by a preview build", () => {
  class RecordingResponse {
    readonly headers = new Map<string, string>()
    body = ""
    setHeader(name: string, value: string) {
      this.headers.set(name, value)
    }
    end(body: string) {
      this.body = body
    }
  }

  it("answers /sw.js with a worker that clears caches and unregisters itself", () => {
    const response = new RecordingResponse()

    sendDevWorkerReset(response)

    expect(response.headers.get("Content-Type")).toBe("text/javascript")
    expect(response.headers.get("Cache-Control")).toBe("no-cache")
    expect(response.body).toContain("self.skipWaiting()")
    expect(response.body).toContain("caches.delete(key)")
    expect(response.body).toContain("self.registration.unregister()")
    expect(SERVICE_WORKER_PATH).toBe("/sw.js")
  })

  it("only runs in dev", () => {
    expect(devWorkerReset().apply).toBe("serve")
  })
})
