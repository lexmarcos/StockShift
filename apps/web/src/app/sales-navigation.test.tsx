import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { NAV_SECTIONS, visibleSections } from "@/config/navigation"
import type { Device } from "@/testing/render-app"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

/** The sections in the tab bar (phone) or the sidebar (desktop): both are "Seções". */
function tabs(): string[] {
  const nav = screen.getByRole("navigation", { name: "Seções" })
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
    .filter((text) =>
      ["Início", "Vendas", "Estoque", "Produtos", "Conta"].includes(text)
    )
}

function labels(permissions: string[], reachesStore: boolean): string[] {
  return visibleSections(NAV_SECTIONS, permissions, reachesStore).map(
    (s) => s.label
  )
}

describe("visibleSections and sales", () => {
  it("shows Vendas to whoever sells or cancels and reaches a store, never more than 5 sections", () => {
    expect(labels(["sales.create"], true)).toEqual([
      "Início",
      "Vendas",
      "Estoque",
      "Produtos",
      "Conta",
    ])
    expect(labels(["sales.cancel"], true)).toContain("Vendas")
    expect(labels(["sales.create"], false)).not.toContain("Vendas")
    expect(labels(["stock.manage"], true)).not.toContain("Vendas")
    expect(NAV_SECTIONS.length).toBeLessThanOrEqual(5)
  })
})

describe.each<Device>(["phone", "desktop"])(
  "the Vendas section (%s)",
  (device) => {
    it("appears for a seller in her store and opens the sales", async () => {
      const app = openSales("/", device, salesSession({ seller: true }))

      await waitFor(() =>
        expect(tabs()).toEqual([
          "Início",
          "Vendas",
          "Estoque",
          "Produtos",
          "Conta",
        ])
      )
      await app.user.click(screen.getByRole("link", { name: "Vendas" }))

      expect(
        await screen.findByRole("heading", { name: "Vendas" })
      ).toBeVisible()
      expect(screen.getByRole("link", { name: "Nova venda" })).toBeVisible()
      expect(screen.getByRole("link", { name: /Clientes/ })).toBeVisible()
    })

    it("lets a role that only cancels read sales, without selling", async () => {
      openSales(
        "/vendas",
        device,
        salesSession({ permissions: ["sales.cancel"] })
      )

      expect(
        await screen.findByRole("heading", { name: "Vendas" })
      ).toBeVisible()
      expect(screen.queryByRole("link", { name: "Nova venda" })).toBeNull()
    })

    it("says there's no access to someone without a sales permission", async () => {
      const session = salesSession({ permissions: ["stock.manage"] })
      openSales("/vendas/nova", device, session)

      expect(
        await screen.findByRole("heading", { name: "Sem acesso" })
      ).toBeVisible()
      await waitFor(() => expect(tabs()).not.toContain("Vendas"))
    })
  }
)

describe("selling and the stock agree", () => {
  it("shows the sold unit as sold, with a link to its sale (phone)", async () => {
    const session = salesSession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 1,
    })
    const [code = ""] = session.inventory.unitCodes("Natal")
    session.sales.withSale({ id: "sale-1", store: "Natal", codes: [code] })
    openSales(`/estoque/unidades/${code}`, "phone", session)

    const label = await screen.findByRole("article", {
      name: `Etiqueta ${code}`,
    })
    expect(within(label).getByText(/^Vendida/)).toBeVisible()
    expect(screen.getByRole("link", { name: "Ver venda" })).toHaveAttribute(
      "href",
      "/vendas/sale-1"
    )
  })

  it("keeps Vendas out for someone in no store", async () => {
    const session = salesSession({ seller: true })
    session.inventory.store.stores.forEach((store) => store.members.clear())
    const app = openSales("/", "phone", session)
    await waitFor(() =>
      expect(session.inventory.requestsTo("stores")).not.toHaveLength(0)
    )

    await app.user.click(screen.getByRole("link", { name: "Conta" }))
    await screen.findByRole("heading", { name: "Conta" })
    expect(tabs()).toEqual(["Início", "Produtos", "Conta"])
  })
})
