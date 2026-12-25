import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { findToast } from "@/testing/find-toast"
import {
  BARCODE,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"

// "Estoque que eu já tinha": an entry of what she already owned, which
// isn't a purchase of the month. The cost is asked all the same.

beforeAll(async () => {
  await Promise.all([preloadInventoryRoutes(), preloadLabelChunks()])
})

const SCANNER = "Escanear produtos"

function natalSession() {
  return inventorySession({ stores: ["Natal"] })
}

function ownedOption() {
  return screen.findByRole("checkbox", { name: "Estoque que eu já tinha" })
}

async function scanSabonete(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  await typeInScanner(user, SCANNER, BARCODE.sabonete)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

describe("Dar entrada: estoque que já tinha", () => {
  it("is off by default, survives a reload, is recorded and resets for the next entry", async () => {
    const session = natalSession()
    const first = openInventory("/estoque/entrada", "phone", session)
    const option = await ownedOption()
    expect(option).not.toBeChecked()
    expect(option).toHaveAccessibleDescription("Não conta como compra do mês.")
    await scanSabonete(first.user)
    await first.user.click(await ownedOption())
    cleanup()

    const app = openInventory("/estoque/entrada", "phone", session)
    expect(await ownedOption()).toBeChecked()
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    expect(screen.getByLabelText("Custo por unidade")).toHaveFocus()
    await app.user.type(screen.getByLabelText("Custo por unidade"), "4,50")
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    expect(await screen.findByText(/^Estoque que eu já tinha,/)).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Registrar entrada" })
    )
    await findToast("Entrada registrada: 1 unidade")

    const [request] = session.inventory.requestsTo("createEntry")
    expect(request?.body).toMatchObject({
      kind: "opening",
      items: [{ unit_cost_cents: 450 }],
    })
    expect(
      await screen.findByText("Estoque que já existia", { selector: "dd" })
    ).toBeInTheDocument()
    cleanup()

    openInventory("/estoque/entrada", "phone", session)
    expect(await ownedOption()).not.toBeChecked()
  })

  it("marks only the entries that weren't purchases in the list", async () => {
    const session = natalSession()
    session.inventory
      .withStock({ store: "Natal", variantId: "v-sab", quantity: 1 })
      .withStock({
        store: "Natal",
        variantId: "v-sab",
        quantity: 2,
        kind: "opening",
      })
    openInventory("/estoque/entradas", "phone", session)

    const list = await screen.findByRole("list", { name: "Entradas" })
    const [newest, oldest] = within(list).getAllByRole("listitem")
    expect(newest).toHaveTextContent("Estoque que já existia")
    expect(oldest).not.toHaveTextContent("Compra")
    expect(oldest).not.toHaveTextContent("Estoque que já existia")
  })
})
