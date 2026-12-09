import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { NAV_SECTIONS, visibleSections } from "@/config/navigation"
import { inventorySession, openInventory } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

/** The sections in the tab bar (phone) or the sidebar (desktop): both are "Seções". */
function tabs(): string[] {
  const nav = screen.getByRole("navigation", { name: "Seções" })
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
    .filter((text) => ["Início", "Estoque", "Produtos", "Conta"].includes(text))
}

describe("visibleSections and stores", () => {
  it("shows Estoque only to someone who reaches a store", () => {
    expect(visibleSections(NAV_SECTIONS, [], true).map((s) => s.label)).toEqual(
      ["Início", "Estoque", "Produtos", "Conta"]
    )
    expect(
      visibleSections(NAV_SECTIONS, [], false).map((s) => s.label)
    ).toEqual(["Início", "Produtos", "Conta"])
  })
})

describe.each<Device>(["phone", "desktop"])(
  "the Estoque section (%s)",
  (device) => {
    it("appears for a seller in one store", async () => {
      openInventory(
        "/",
        device,
        inventorySession({
          owner: false,
          memberOf: ["Janduís"],
          permissions: [],
        })
      )

      await waitFor(() =>
        expect(tabs()).toEqual(["Início", "Estoque", "Produtos", "Conta"])
      )
    })

    it("stays out for someone in no store", async () => {
      const app = openInventory(
        "/",
        device,
        inventorySession({ owner: false, memberOf: [], permissions: [] })
      )
      await waitFor(() =>
        expect(app.session.inventory.requestsTo("stores")).not.toHaveLength(0)
      )

      // A page change later, the stores answer (none) has long been applied.
      await app.user.click(screen.getByRole("link", { name: "Conta" }))
      await screen.findByRole("heading", { name: "Conta" })
      expect(tabs()).toEqual(["Início", "Produtos", "Conta"])
    })

    it("appears for whoever may create the first store", async () => {
      openInventory(
        "/",
        device,
        inventorySession({
          stores: [],
          owner: false,
          permissions: ["stores.manage"],
        })
      )

      await waitFor(() =>
        expect(tabs()).toEqual(["Início", "Estoque", "Produtos", "Conta"])
      )
    })
  }
)
