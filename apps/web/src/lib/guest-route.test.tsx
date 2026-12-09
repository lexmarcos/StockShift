import { QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { Outlet, RouterProvider, createMemoryRouter } from "react-router"
import { describe, expect, it } from "vitest"

import { createHold } from "@/testing/fake-http"
import type { MeResponse } from "@/types/api"

import { GuestRoute, getMeQueryOptions } from "./auth"
import { createQueryClient } from "./react-query"

const SIGNED_IN: MeResponse = {
  user_id: "u1",
  tenant_id: "t1",
  email: "ana@acme.com",
  display_name: "Ana",
  company_name: "Acme",
  permissions: [],
  must_change_password: false,
}

function SignedInHome() {
  return <h1>Início</h1>
}

describe("GuestRoute", () => {
  // The redirect waits for the next page's chunks (the shell's among them,
  // on 4G); the login screen is gone by then, so show the spinner instead
  // of a blank page.
  it("shows the spinner while a signed-in visitor's next page loads", async () => {
    const homeChunk = createHold()
    const queryClient = createQueryClient()
    queryClient.setQueryData(getMeQueryOptions().queryKey, SIGNED_IN)
    const router = createMemoryRouter(
      [
        {
          path: "/entrar",
          element: (
            <GuestRoute>
              <Outlet />
            </GuestRoute>
          ),
        },
        {
          path: "/",
          lazy: async () => {
            await homeChunk.promise
            return { Component: SignedInHome }
          },
        },
      ],
      { initialEntries: ["/entrar"] }
    )

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    await waitFor(() => expect(router.state.navigation.state).toBe("loading"))
    expect(screen.getByRole("status")).toHaveTextContent("Carregando")
    homeChunk.release()
    expect(await screen.findByRole("heading", { name: "Início" })).toBeVisible()
  })
})
