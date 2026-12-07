import { render, screen } from "@testing-library/react"
import { RouterProvider, createMemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"

import { RouteError } from "./route-error"

function BrokenScreen(): never {
  throw new Error("chunk failed to load")
}

describe("RouteError", () => {
  it("replaces a crashed screen with a way to reload", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const router = createMemoryRouter([
      { path: "/", Component: BrokenScreen, ErrorBoundary: RouteError },
    ])

    render(<RouterProvider router={router} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta tela não abriu."
    )
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeVisible()
  })
})
