/// <reference types="vitest/config" />
import { resolve } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv, type ProxyOptions } from "vite"
import { VitePWA } from "vite-plugin-pwa"

import { loginBundleBudget } from "./build/login-bundle-budget.ts"
import { DEFAULT_API_BASE, devWorkerReset, pwaOptions } from "./build/pwa.ts"

// The web calls same-origin `/api/...`; the dev server forwards it to the
// Rust API without the prefix. Same origin = no CORS and a first-party
// session cookie. The API still checks `Origin` on writes (CSRF), so a
// LAN origin must be in apps/api/.env ALLOWED_ORIGINS (CLAUDE.md "API proxy").
const API_TARGET = process.env.STOCKSHIFT_API_URL ?? "http://127.0.0.1:8081"

const apiProxy: Record<string, ProxyOptions> = {
  "/api": {
    target: API_TARGET,
    rewrite: (path) => path.replace(/^\/api/, ""),
  },
}

const REACT_VENDOR_MODULES =
  /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/

// Phone testing needs HTTPS for the camera: `tailscale serve` puts the dev
// server behind https://<machine>.<tailnet>.ts.net (CLAUDE.md "HTTPS on a
// phone"). Vite refuses unknown Host headers, so allow that domain only.
const TAILSCALE_HOSTS = [".ts.net"]

// Tests that run real WebAssembly (see the "wasm" test project below).
const WASM_TESTS = [
  "src/lib/zxing-detector.repo.test.ts",
  "src/components/labels/label-round-trip.repo.test.ts",
]

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    loginBundleBudget(),
    // Builds the service worker (production only; dev and tests have none).
    VitePWA(
      pwaOptions({
        apiBase:
          loadEnv(mode, import.meta.dirname, "VITE_APP_").VITE_APP_API_URL ??
          DEFAULT_API_BASE,
      })
    ),
    // Dev only: removes a worker a preview build left on this origin.
    devWorkerReset(),
  ],
  resolve: {
    alias: [
      { find: "@", replacement: resolve(import.meta.dirname, "./src") },
      // jsPDF's optional HTML/SVG helpers, never used by the labels: a stub
      // instead of three chunks the service worker would precache.
      {
        find: /^(html2canvas|dompurify|canvg)$/,
        replacement: resolve(
          import.meta.dirname,
          "./src/lib/jspdf-unused-modules.ts"
        ),
      },
    ],
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // React and the router change only on upgrades: in their own
          // chunk they stay in the browser cache across app deploys. Only
          // packages every screen loads anyway — a broad /node_modules/
          // group would drag signed-in-only libraries into the login's JS.
          groups: [{ name: "react-vendor", test: REACT_VENDOR_MODULES }],
        },
      },
    },
  },
  server: { proxy: apiProxy, allowedHosts: TAILSCALE_HOSTS },
  preview: { proxy: apiProxy, allowedHosts: TAILSCALE_HOSTS },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/testing/setup-tests.ts"],
    // Room for several 5 s findBy waits (setup-tests.ts) on a loaded machine.
    testTimeout: 15_000,
    // One jsdom worker per core (12 here) took ~4 GB; with Rust builds and
    // other agents running, the 15 GB machine ran out of memory and the
    // desktop session was killed (2026-12-09). Four workers keep the suite
    // fast enough and the memory bounded.
    maxWorkers: 4,
    projects: [
      {
        extends: true,
        test: {
          name: "app",
          include: [
            "src/**/*.test.{ts,tsx}",
            "lint/**/*.test.js",
            "build/**/*.test.ts",
          ],
          exclude: [...WASM_TESTS, "**/node_modules/**"],
        },
      },
      {
        // Compiling the ~1 MB zxing wasm takes every core for a moment (Bun
        // compiles wasm on parallel threads). Run alongside the app tests it
        // made their cold first `findBy*` time out on a loaded machine, so
        // it runs after them.
        extends: true,
        test: {
          name: "wasm",
          include: WASM_TESTS,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
}))
