import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { COMPACT_VIEWPORT_QUERY } from "@/hooks/use-device-traits"
import { FakeMediaQueries } from "@/testing/fake-media-queries"

function renderOverlay(options: { fullscreen?: boolean } = {}) {
  const onOpenChange = vi.fn()
  render(
    <ResponsiveOverlay
      open
      onOpenChange={onOpenChange}
      title="Novo produto"
      footer={<button type="button">Salvar</button>}
      fullscreen={options.fullscreen}
    >
      <p>corpo</p>
    </ResponsiveOverlay>
  )
  return onOpenChange
}

describe("ResponsiveOverlay on phones", () => {
  it("opens as a bottom drawer that closes with the X button", async () => {
    FakeMediaQueries.install({ [COMPACT_VIEWPORT_QUERY]: true })
    const onOpenChange = renderOverlay()

    expect(
      document.querySelector('[data-slot="drawer-content"]')
    ).not.toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Fechar" }))

    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
  })

  it("becomes a full-screen modal when fullscreen is set", () => {
    FakeMediaQueries.install({ [COMPACT_VIEWPORT_QUERY]: true })
    renderOverlay({ fullscreen: true })

    expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull()
    expect(screen.getByRole("dialog")).toHaveAttribute("data-fullscreen")
  })
})

describe("ResponsiveOverlay on desktop", () => {
  it("opens as a centered dialog, never full screen", () => {
    FakeMediaQueries.install({ [COMPACT_VIEWPORT_QUERY]: false })
    renderOverlay({ fullscreen: true })

    const dialog = screen.getByRole("dialog", { name: "Novo produto" })
    expect(dialog).not.toHaveAttribute("data-fullscreen")
    expect(screen.getByRole("button", { name: "Salvar" })).toBeVisible()
  })
})
