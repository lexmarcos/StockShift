import type { ComponentType } from "react"
import { Outlet, createBrowserRouter, type RouteObject } from "react-router"

import { FullScreenLoading } from "@/components/feedback/full-screen-status"
import { paths } from "@/config/paths"
import { GuestRoute, ProtectedRoute } from "@/lib/auth"

import { RouteError } from "./route-error"

type RouteModule = { default: ComponentType }

/** Route modules export their screen as `default` (CLAUDE.md "Naming"). */
async function lazyRoute(load: () => Promise<RouteModule>) {
  const module = await load()
  return { Component: module.default }
}

function GuestOnly() {
  return (
    <GuestRoute>
      <Outlet />
    </GuestRoute>
  )
}

function SignedIn() {
  return (
    <ProtectedRoute>
      <Outlet />
    </ProtectedRoute>
  )
}

/** Shared by the browser router and the tests' memory router. */
export const routes: RouteObject[] = [
  {
    ErrorBoundary: RouteError,
    // Shown while the first screen's lazy chunk loads.
    HydrateFallback: FullScreenLoading,
    children: [
      {
        Component: GuestOnly,
        children: [
          {
            path: paths.auth.login.path,
            lazy: () => lazyRoute(() => import("./routes/auth/login")),
          },
          {
            path: paths.auth.signup.path,
            lazy: () => lazyRoute(() => import("./routes/auth/signup")),
          },
        ],
      },
      {
        Component: SignedIn,
        children: [
          {
            path: paths.home.path,
            lazy: () => lazyRoute(() => import("./routes/app/home")),
          },
          {
            path: paths.account.password.path,
            lazy: () =>
              lazyRoute(() => import("./routes/account/change-password")),
          },
        ],
      },
      { path: "*", lazy: () => lazyRoute(() => import("./routes/not-found")) },
    ],
  },
]

export function createAppRouter() {
  return createBrowserRouter(routes)
}
