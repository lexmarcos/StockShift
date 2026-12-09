/// <reference types="vitest/config" />
import { resolve } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv, type ProxyOptions } from "vite"
import { VitePWA } from "vite-plugin-pwa"

import { loginBundleBudget } from "./build/login-bundle-budget.ts"
import { DEFAULT_API_BASE, pwaOptions } from "./build/pwa.ts"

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
  ],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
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
    include: [
      "src/**/*.test.{ts,tsx}",
      "lint/**/*.test.js",
      "build/**/*.test.ts",
    ],
  },
}))
