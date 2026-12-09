import { useEffect, useState, type ComponentType, type ReactNode } from "react"
import { Outlet } from "react-router"

import { FullScreenLoading } from "@/components/feedback/full-screen-status"

type ShellComponent = ComponentType<{ children: ReactNode }>
export type ShellModule = { default: ShellComponent }
export type ShellLoader = () => Promise<ShellModule>

/**
 * Fetches the signed-in frame (tab bar, sidebar, tooltips) as its own chunk,
 * so `/entrar` and `/criar-conta` don't download it. The build fails if it
 * creeps back into their JS (`build/login-bundle-budget.ts`).
 */
export function loadAppShell(): Promise<ShellModule> {
  return import("@/components/layouts/app-shell").then((module) => ({
    default: module.AppShell,
  }))
}

type LoadedShell = { Shell: ShellComponent } | { failure: unknown }

/**
 * The shell boundary for one router: `WithShell` (layout route element)
 * and `preload` share a single fetch.
 *
 * Not `React.lazy` + `Suspense`: React holds content back for 300ms after
 * a Suspense fallback shows, which would delay every signed-in page load,
 * even with the chunk already in the browser cache.
 *
 * @example const shell = createLazyShell(loadAppShell); <shell.WithShell />
 */
export function createLazyShell(load: ShellLoader) {
  let loaded: LoadedShell | undefined
  let pending: Promise<LoadedShell> | undefined
  const preload = () =>
    (pending ??= load().then(
      (module) => (loaded = { Shell: module.default }),
      (failure: unknown) => (loaded = { failure })
    ))

  // Only rendered under `ProtectedRoute`, so an anonymous visitor of `/`
  // goes to login without the chunk. Same spinner as the guard's, so
  // nothing jumps; a failed chunk (old tab after a deploy) throws to
  // `RouteError`, which offers a reload.
  function WithShell() {
    const [shell, setShell] = useState(loaded)
    useEffect(() => {
      let mounted = true
      if (!shell) void preload().then((result) => mounted && setShell(result))
      return () => {
        mounted = false
      }
    }, [shell])
    if (!shell) return <FullScreenLoading />
    if ("failure" in shell) throw shell.failure
    return (
      <shell.Shell>
        <Outlet />
      </shell.Shell>
    )
  }

  return { WithShell, preload }
}
