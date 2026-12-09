import { QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import { Component, type ReactNode } from "react"
import { RouterProvider, createMemoryRouter } from "react-router"
import { expect, it } from "vitest"

import {
  COMPACT_VIEWPORT_QUERY,
  TAB_BAR_VIEWPORT_QUERY,
  useCompactViewport,
} from "@/hooks/use-device-traits"
import { getMeQueryOptions, ProtectedRoute, useUser } from "@/lib/auth"
import { createQueryClient } from "@/lib/react-query"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { FakeMediaQueries } from "@/testing/fake-media-queries"
import { renderApp } from "@/testing/render-app"
import { testServer } from "@/testing/test-server"

class CatchCrash extends Component<
  { children: ReactNode },
  { crash: string | null }
> {
  state = { crash: null }
  static getDerivedStateFromError(error: unknown) {
    return { crash: String(error) }
  }
  render() {
    return this.state.crash ?? this.props.children
  }
}

/** Reads the user and re-renders on its own when the viewport changes. */
function Probe() {
  const user = useUser()
  const compact = useCompactViewport()
  return <h1>{`${user.display_name} ${compact ? "phone" : "desktop"}`}</h1>
}

it("never renders a screen without a user between session end and redirect", async () => {
  const media = FakeMediaQueries.install({ [COMPACT_VIEWPORT_QUERY]: true })
  testServer.use(
    ...new FakeAuthApi()
      .withAccount({ email: "ana@acme.com", password: "senha-forte-123" })
      .loggedInAs("ana@acme.com")
      .handlers()
  )
  const queryClient = createQueryClient({ queries: { retry: false } })
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <CatchCrash>
            <ProtectedRoute>
              <Probe />
            </ProtectedRoute>
          </CatchCrash>
        ),
      },
      { path: "/entrar", element: <h1>Entrar</h1> },
    ],
    { initialEntries: ["/"] }
  )
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole("heading", { name: "Ana Souza phone" })

  // The session ends (global 401) and, before the query observers hear of
  // it, the screen re-renders for its own reason (here: the viewport).
  act(() => {
    queryClient.setQueryData(getMeQueryOptions().queryKey, null)
    media.set(COMPACT_VIEWPORT_QUERY, false)
  })

  expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
})

it("keeps the real shell alive through a session end mid-resize", async () => {
  const app = renderApp("/", {
    api: new FakeAuthApi()
      .withAccount({ email: "ana@acme.com", password: "senha-forte-123" })
      .loggedInAs("ana@acme.com"),
  })
  await screen.findByRole("navigation", { name: "Seções" })

  // The shell reads the user and the tab-bar query: same window as above.
  act(() => {
    app.queryClient.setQueryData(getMeQueryOptions().queryKey, null)
    app.media.set(TAB_BAR_VIEWPORT_QUERY, false)
  })

  expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
})
