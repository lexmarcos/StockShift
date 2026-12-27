import { render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { createQueryClient } from "@/lib/react-query"
import { createToasts } from "@/lib/toasts"
import { FakeMediaQueries } from "@/testing/fake-media-queries"

import { AppProvider } from "./provider"

afterEach(() => localStorage.clear())

function renderOnDarkPhone() {
  FakeMediaQueries.install({ "(prefers-color-scheme: dark)": true })
  render(
    <AppProvider
      queryClient={createQueryClient()}
      toastManager={createToasts()}
    >
      <p>app</p>
    </AppProvider>
  )
  return document.documentElement
}

describe("theme on first open", () => {
  it("is light even on a phone in dark mode", () => {
    const page = renderOnDarkPhone()

    expect(page).toHaveClass("light")
    expect(page).not.toHaveClass("dark")
  })

  it("keeps a choice made before", () => {
    localStorage.setItem("theme", "dark")

    expect(renderOnDarkPhone()).toHaveClass("dark")
  })
})
