import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import {
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(preloadInventoryRoutes)

const DEVICES: Device[] = ["phone", "desktop"]

/**
 * Two Kaiak 25 ml that cost R$ 35,00 each, in Natal, seen by someone with
 * `permissions` who works in Natal.
 */
function stockedFor(permissions: string[]) {
  const session = inventorySession({
    permissions,
    owner: false,
    memberOf: ["Natal"],
  })
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 2,
    costCents: 3500,
    lotCode: "KA77",
    expiresOn: dayFromToday(200),
  })
  const [code = ""] = session.inventory.unitCodes("Natal")
  const entryId = session.inventory.store.entries[0]?.id ?? ""
  return { session, code, entryId }
}

describe.each(DEVICES)("costs without costs.view (%s)", (device) => {
  it("shows a seller the unit without its cost", async () => {
    const { session, code } = stockedFor(["sales.create"])
    openInventory(`/estoque/unidades/${code}`, device, session)

    const label = await screen.findByRole("article", {
      name: `Etiqueta ${code}`,
    })
    expect(within(label).getByText("KA77")).toBeVisible()
    expect(within(label).queryByText("Custo")).toBeNull()
    expect(within(label).queryByText("R$ 35,00")).toBeNull()
  })

  it("shows someone who stocks but can't see costs the entry without them", async () => {
    const { session, entryId } = stockedFor(["stock.manage"])
    openInventory(`/estoque/entradas/${entryId}`, device, session)

    expect(await screen.findByText("Kaiak · 25 ml")).toBeVisible()
    expect(screen.getByText("2 un.")).toBeVisible()
    expect(screen.queryByText(/cada$/)).toBeNull()
  })

  it("shows the cost to someone holding costs.view", async () => {
    const { session, code } = stockedFor(["costs.view"])
    openInventory(`/estoque/unidades/${code}`, device, session)

    const label = await screen.findByRole("article", {
      name: `Etiqueta ${code}`,
    })
    expect(within(label).getByText("Custo")).toBeVisible()
    expect(within(label).getByText("R$ 35,00")).toBeVisible()
  })
})
