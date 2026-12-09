import type { ComponentType } from "react"
import { Outlet, createBrowserRouter, type RouteObject } from "react-router"

import { FullScreenLoading } from "@/components/feedback/full-screen-status"
import { AppShell } from "@/components/layouts/app-shell"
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

/** Signed-in sections: tab bar / sidebar around the page. */
function WithShell() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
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
            Component: WithShell,
            children: [
              {
                path: paths.home.path,
                lazy: () => lazyRoute(() => import("./routes/app/home")),
              },
              {
                path: paths.account.root.path,
                lazy: () => lazyRoute(() => import("./routes/account/account")),
              },
              {
                path: paths.account.users.path,
                lazy: () => lazyRoute(() => import("./routes/account/users")),
              },
              {
                path: paths.account.roles.path,
                lazy: () => lazyRoute(() => import("./routes/account/roles")),
              },
            ],
          },
          // Outside the shell: the forced change must offer no way around
          // it, and the voluntary one is the same focused task with
          // "Cancelar" as its way out (CLAUDE.md "Navigation").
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
