import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { preloadCatalogRoutes, shownBrl } from "@/testing/catalog-fixtures"
import {
  inventorySession,
  openInventory,
  type InventorySession,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

beforeAll(preloadCatalogRoutes)

/**
 * Ana's two stores with stock: Kaiak 12 units in 3 lots (two lots, 5 units,
 * in Natal; one lot, 7 units, in Janduís), Sabonete 1 unit in Natal; two
 * perfumes in subcategories, none in stock. Natal is her current store.
 */
function stocked(session: InventorySession = inventorySession()) {
  session.catalog
    .withCategory("Perfume")
    .withCategory("Masculino", "Perfume")
    .withCategory("Perfumes")
    .withCategory("Perfumes masculinos", "Perfumes")
    .withProduct({
      name: "Humor Paz e Humor",
      brand: "Natura",
      category: "Masculino",
      variants: [{ price: 12990 }],
    })
    .withProduct({
      name: "Essencial Oud",
      category: "Perfumes masculinos",
      variants: [{ price: 21990 }],
    })
  const lot = (
    store: string,
    variantId: string,
    quantity: number,
    code: string
  ) =>
    session.inventory.withStock({ store, variantId, quantity, lotCode: code })
  lot("Natal", "v-kaiak-25", 2, "A1")
  lot("Natal", "v-kaiak-25", 3, "A2")
  lot("Janduís", "v-kaiak-100", 7, "B1")
  lot("Natal", "v-sab", 1, "S1")
  return session
}

/** How many product ids each `/stock/products` request carried, in order. */
function askedIds(session: InventorySession): number[] {
  return session.inventory
    .requestsTo("productStock")
    .map((r) => r.query.get("product_ids")?.split(",").length ?? 0)
}

async function rowOf(name: string): Promise<HTMLElement> {
  const row = (await screen.findByText(name)).closest("a")
  if (!row) throw new Error(`"${name}" isn't a link`)
  return row
}

describe("product list stock", () => {
  it.each(DEVICES)(
    "shows brand · category, price and the current store's stock on each row (%s)",
    async (device) => {
      const { session } = openInventory("/produtos", device, stocked())

      const kaiak = await rowOf("Kaiak")
      expect(
        within(kaiak).getByText(`${shownBrl(6990)} a ${shownBrl(13990)}`)
      ).toBeVisible()
      expect(await within(kaiak).findByText("5 un. · 2 lotes")).toBeVisible()
      expect(within(kaiak).getByText("5 unidades em 2 lotes")).toHaveClass(
        "sr-only"
      )
      expect(within(kaiak).getByText("2 variações")).toBeVisible()
      const soap = await rowOf("Sabonete")
      expect(within(soap).getByText("1 un. · 1 lote")).toBeVisible()
      const humor = await rowOf("Humor Paz e Humor")
      expect(
        within(humor).getByText("Natura · Perfume Masculino")
      ).toBeVisible()
      expect(within(humor).getByText(shownBrl(12990))).toBeVisible()
      expect(within(humor).getByText("Sem estoque")).toBeVisible()
      const oud = await rowOf("Essencial Oud")
      expect(within(oud).getByText("Perfumes masculinos")).toBeVisible()
      expect(session.inventory.requestsTo("productStock")).toHaveLength(1)
    }
  )

  it("asks for stock once per loaded page", async () => {
    const session = inventorySession()
    for (let n = 0; n < 31; n += 1)
      session.catalog.withProduct({
        name: `Produto ${String(n).padStart(2, "0")}`,
      })
    const { user } = openInventory("/produtos", "phone", session)

    await screen.findByText("Kaiak")
    await waitFor(() =>
      expect(screen.getAllByText("Sem estoque")).toHaveLength(30)
    )
    expect(askedIds(session)).toEqual([30])
    await user.click(screen.getByRole("button", { name: "Carregar mais" }))
    await waitFor(() =>
      expect(screen.getAllByText("Sem estoque")).toHaveLength(33)
    )
    expect(askedIds(session)).toEqual([30, 3])
    const [first, second] = session.inventory
      .requestsTo("productStock")
      .map((r) => r.query.get("product_ids")?.split(",") ?? [])
    expect(first).toContain("p-kaiak")
    expect(second).not.toContain("p-kaiak")
  })

  it("shows a small placeholder while the stock loads", async () => {
    const session = stocked()
    const release = session.inventory.hold("productStock")
    openInventory("/produtos", "phone", session)

    const kaiak = await rowOf("Kaiak")
    expect(
      await within(kaiak).findByTestId("product-stock-loading")
    ).toBeInTheDocument()
    release()
    expect(await within(kaiak).findByText("5 un. · 2 lotes")).toBeVisible()
    expect(within(kaiak).queryByTestId("product-stock-loading")).toBeNull()
  })

  it("keeps the list when the stock fails, without the stock line", async () => {
    const session = stocked()
    session.inventory.failWith("productStock", { status: 500 })
    openInventory("/produtos", "phone", session)

    const kaiak = await rowOf("Kaiak")
    await waitFor(() =>
      expect(session.inventory.requestsTo("productStock")).toHaveLength(1)
    )
    await waitFor(() =>
      expect(screen.queryByTestId("product-stock-loading")).toBeNull()
    )
    expect(
      within(kaiak).getByText(`${shownBrl(6990)} a ${shownBrl(13990)}`)
    ).toBeVisible()
    expect(screen.queryByText(/un\. ·|Sem estoque/)).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  const storeless: Array<[string, Parameters<typeof inventorySession>[0]]> = [
    ["a member of no store", { owner: false, memberOf: [], permissions: [] }],
    [
      "an owner whose company has no store yet",
      { stores: [], permissions: ["stores.manage", "catalog.manage"] },
    ],
  ]
  it.each(storeless)(
    "asks nothing and shows no stock line to %s",
    async (_, options) => {
      const session = inventorySession(options)
      const { queryClient } = openInventory("/produtos", "phone", session)

      await rowOf("Kaiak")
      await waitFor(() =>
        expect(queryClient.getQueryState(["stores", "list"])?.status).toBe(
          "success"
        )
      )
      await screen.findByText("Sabonete")
      expect(screen.queryByText(/un\. ·|Sem estoque/)).toBeNull()
      expect(screen.queryByTestId("product-stock-loading")).toBeNull()
      expect(session.inventory.requestsTo("productStock")).toHaveLength(0)
    }
  )
})
