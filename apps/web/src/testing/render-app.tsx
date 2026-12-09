import { render } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RouterProvider, createMemoryRouter } from "react-router"

import { AppProvider } from "@/app/provider"
import { routes } from "@/app/router"
import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
  TAB_BAR_VIEWPORT_QUERY,
} from "@/hooks/use-device-traits"
import { createQueryClient } from "@/lib/react-query"
import { createToasts } from "@/lib/toasts"
import type { FakeAccessApi } from "@/testing/fake-access-api"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { FakeMediaQueries } from "@/testing/fake-media-queries"
import { testServer } from "@/testing/test-server"

export type Device = "phone" | "desktop"

/** Phone = touch + narrow viewport; desktop = mouse + wide viewport. */
export function installDevice(device: Device): FakeMediaQueries {
  const phone = device === "phone"
  return FakeMediaQueries.install({
    [COARSE_POINTER_QUERY]: phone,
    [COMPACT_VIEWPORT_QUERY]: phone,
    [TAB_BAR_VIEWPORT_QUERY]: phone,
  })
}

/**
 * Renders the real app (routes, guards, providers) at `url` against a fake
 * API (`access` adds user and role management), on a fresh query client.
 *
 * @example const { user, router } = renderApp("/entrar", { api: new FakeAuthApi() })
 */
export function renderApp(
  url: string,
  options: { api?: FakeAuthApi; access?: FakeAccessApi; device?: Device } = {}
) {
  const api = options.api ?? new FakeAuthApi()
  const media = installDevice(options.device ?? "phone")
  testServer.use(...api.handlers(), ...(options.access?.handlers() ?? []))
  const queryClient = createQueryClient({ queries: { retry: false } })
  const router = createMemoryRouter(routes, { initialEntries: [url] })
  const user = userEvent.setup()
  render(
    <AppProvider queryClient={queryClient} toastManager={createToasts()}>
      <RouterProvider router={router} />
    </AppProvider>
  )
  return { api, router, user, queryClient, media }
}
