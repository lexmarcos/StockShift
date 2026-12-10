import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { chooseAction } from "@/testing/access-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
} from "@/testing/inventory-fixtures"

beforeAll(preloadInventoryRoutes)

/** Kaiak 25 ml: 3 in Natal, 2 of them on their way to Janduís (t-1). */
function inTransit(options: Parameters<typeof inventorySession>[0] = {}) {
  const session = inventorySession(options)
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 3,
  })
  const [first = "", second = ""] = session.inventory.unitCodes("Natal")
  session.inventory.withTransfer({
    id: "t-1",
    from: "Natal",
    to: "Janduís",
    codes: [first, second],
  })
  return { session, moving: first }
}

describe("an open transfer or count", () => {
  it("keeps its stores from being archived (desktop)", async () => {
    const { session } = inTransit()
    const app = openInventory("/conta/lojas", "desktop", session)

    await chooseAction(app.user, "desktop", "Ações de Janduís", "Arquivar")

    expect(
      await findToast(
        "Esta loja tem uma transferência a caminho. Conclua a transferência antes de arquivar."
      )
    ).toBeVisible()
  })

  it("keeps a counted store from being archived (phone)", async () => {
    const session = inventorySession()
    session.inventory.withCount({ id: "c-1", store: "Janduís" })
    const app = openInventory("/conta/lojas", "phone", session)

    await chooseAction(app.user, "phone", "Ações de Janduís", "Arquivar")

    expect(
      await findToast(
        "Esta loja tem uma contagem aberta. Encerre a contagem antes de arquivar."
      )
    ).toBeVisible()
  })
})

describe("units on their way", () => {
  it("count for the destination as 'a caminho', never in its stock (phone)", async () => {
    const { session } = inTransit({
      owner: false,
      memberOf: ["Janduís"],
      permissions: [],
    })
    openInventory("/estoque", "phone", session)

    const row = await screen.findByRole("link", { name: /Kaiak · 25 ml/ })
    expect(within(row).getByText("0 un.")).toBeVisible()
    expect(within(row).getByText("+2 a caminho")).toBeVisible()
  })

  it("show in each store's split across all stores (desktop)", async () => {
    openInventory("/estoque?lojas=todas", "desktop", inTransit().session)

    const row = await screen.findByRole("link", { name: /Kaiak · 25 ml/ })
    expect(within(row).getByText("1 un.")).toBeVisible()
    expect(
      within(row).getByText("Janduís 0 (+2 a caminho) · Natal 1")
    ).toBeVisible()
  })

  it("show on the variant's store label", async () => {
    openInventory("/estoque/variantes/v-kaiak-25", "phone", inTransit().session)

    const janduis = await screen.findByRole("article", { name: "Janduís" })
    expect(within(janduis).getByText("Sem estoque")).toBeVisible()
    expect(within(janduis).getByText("+2 a caminho")).toBeVisible()
    const natal = screen.getByRole("article", { name: "Natal" })
    expect(within(natal).getByText("1 unidade")).toBeVisible()
  })

  it("say where a unit is going and link to its transfer (desktop)", async () => {
    const { session, moving } = inTransit()
    openInventory(`/estoque/unidades/${moving}`, "desktop", session)

    const label = await screen.findByRole("article", {
      name: `Etiqueta ${moving}`,
    })
    expect(
      within(label).getByText("Em transferência para Janduís")
    ).toBeVisible()
    const links = screen.getAllByRole("link", { name: "Ver transferência" })
    for (const link of links)
      expect(link).toHaveAttribute("href", "/estoque/transferencias/t-1")
    expect(
      screen.getByText("Saiu em transferência · Natal → Janduís")
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Dar baixa" })).toBeNull()
  })

  it("follow the latest transfer of a unit that went and is coming back (phone)", async () => {
    const session = inventorySession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 1,
    })
    const [code = ""] = session.inventory.unitCodes("Natal")
    session.inventory
      .withTransfer({
        id: "t-there",
        from: "Natal",
        to: "Janduís",
        codes: [code],
        received: [code],
        completed: "return",
      })
      .withTransfer({
        id: "t-back",
        from: "Janduís",
        to: "Natal",
        codes: [code],
      })
    openInventory(`/estoque/unidades/${code}`, "phone", session)

    const label = await screen.findByRole("article", {
      name: `Etiqueta ${code}`,
    })
    expect(within(label).getByText("Em transferência para Natal")).toBeVisible()
    expect(
      screen.getAllByRole("link", { name: "Ver transferência" })[0]
    ).toHaveAttribute("href", "/estoque/transferencias/t-back")
  })
})
