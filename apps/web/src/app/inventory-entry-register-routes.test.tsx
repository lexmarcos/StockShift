import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { preloadCatalogRoutes } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  BARCODE,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(async () => {
  await Promise.all([preloadInventoryRoutes(), preloadCatalogRoutes()])
})

const SCANNER = "Escanear produtos"

function natalSession(options: Parameters<typeof inventorySession>[0] = {}) {
  return inventorySession({ stores: ["Natal"], ...options })
}

async function scanUnknownTwice(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  await typeInScanner(user, SCANNER, BARCODE.unknown)
  await typeInScanner(user, SCANNER, BARCODE.kaiak25)
  await typeInScanner(user, SCANNER, BARCODE.unknown)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await within(scanner).findByText("1 unidade na entrada · 1 sem cadastro")
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
  const missed = await screen.findByRole("region", { name: "Sem cadastro (1)" })
  await within(missed).findByText("lido 2 vezes")
  return missed
}

/** The full form (the Produtos tab, or "Abrir cadastro completo"). */
async function registerProduct(user: UserEvent, name: string) {
  const nameField = await screen.findByLabelText("Nome")
  await user.type(nameField, name)
  await user.type(screen.getByLabelText("Preço de venda"), "49,90")
  await user.click(screen.getByRole("button", { name: "Salvar produto" }))
  await findToast("Produto cadastrado")
}

/** "Produto novo" inside the entry: the product and its cost. */
async function registerForEntry(user: UserEvent, name: string) {
  const nameField = await screen.findByLabelText("Nome")
  await user.clear(nameField)
  await user.type(nameField, name)
  await user.type(screen.getByLabelText("Preço de venda"), "49,90")
  await user.type(screen.getByLabelText("Custo por unidade"), "24,90")
  await user.click(
    screen.getByRole("button", { name: "Cadastrar e incluir na entrada" })
  )
}

function lines(): Array<[string, string]> {
  return screen
    .getAllByRole("article")
    .map((card) => [
      card.getAttribute("aria-label") ?? "",
      within(card).getByLabelText<HTMLInputElement>("Quantidade").value,
    ])
}

describe.each<Device>(["phone", "desktop"])(
  "Dar entrada: registering a product on the way (%s)",
  (device) => {
    it("comes back to the entry with the line and every read of its code", async () => {
      const app = openInventory("/estoque/entrada", device, natalSession())
      const missed = await scanUnknownTwice(app.user)

      await app.user.click(
        within(missed).getByRole("link", { name: "Cadastrar produto" })
      )
      expect(
        await screen.findByRole("link", { name: /Dar entrada/ })
      ).toBeVisible()
      expect(
        await screen.findByRole("heading", { name: "Produto novo", level: 1 })
      ).toBeVisible()
      expect(app.router.state.location.search).toBe(
        `?codigo=${BARCODE.unknown}`
      )
      await registerForEntry(app.user, "Batom Matte")

      expect(
        await screen.findByRole("article", { name: "Batom Matte" })
      ).toBeVisible()
      expect(app.router.state.location.pathname).toBe("/estoque/entrada")
      expect(app.router.state.location.search).toBe("")
      expect(lines()).toEqual([
        ["Kaiak · 25 ml", "1"],
        ["Batom Matte", "2"],
      ])
      expect(screen.queryByRole("region", { name: /Sem cadastro/ })).toBeNull()

      // A reload adds nothing twice.
      cleanup()
      openInventory("/estoque/entrada", device, app.session)
      await screen.findByRole("article", { name: "Batom Matte" })
      expect(lines()).toEqual([
        ["Kaiak · 25 ml", "1"],
        ["Batom Matte", "2"],
      ])
    })
  }
)

describe("Dar entrada: registering from the search", () => {
  it("offers to register what the search didn't find, and brings it back", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())

    await app.user.click(
      await screen.findByRole("button", { name: "Buscar produto" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Buscar produto" })
    await app.user.type(
      within(dialog).getByLabelText("Buscar produto"),
      "batom"
    )
    expect(
      await within(dialog).findByText("Nenhum produto encontrado.")
    ).toBeVisible()
    await app.user.click(
      within(dialog).getByRole("link", { name: "Cadastrar produto" })
    )
    expect(app.router.state.location.search).toBe("?nome=batom")
    expect(await screen.findByLabelText("Nome")).toHaveValue("batom")
    await registerForEntry(app.user, "Batom Matte")

    expect(
      await screen.findByRole("article", { name: "Batom Matte" })
    ).toBeVisible()
    expect(lines()).toEqual([["Batom Matte", "1"]])
  })

  it("still brings back a product saved on the full form (“Abrir cadastro completo”)", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    const missed = await scanUnknownTwice(app.user)
    await app.user.click(
      within(missed).getByRole("link", { name: "Cadastrar produto" })
    )
    await app.user.click(
      await screen.findByRole("link", { name: /^Abrir cadastro completo/ })
    )
    expect(app.router.state.location.pathname).toBe("/produtos/novo")
    expect(await screen.findByLabelText("Código")).toHaveValue(BARCODE.unknown)
    await registerProduct(app.user, "Batom Matte")

    expect(
      await screen.findByRole("article", { name: "Batom Matte" })
    ).toBeVisible()
    expect(lines()).toEqual([
      ["Kaiak · 25 ml", "1"],
      ["Batom Matte", "2"],
    ])
  })

  it("keeps the product page when the registration didn't start in an entry", async () => {
    const app = openInventory(
      `/produtos/novo?codigo=${BARCODE.unknown}`,
      "phone",
      natalSession()
    )
    await registerProduct(app.user, "Batom Matte")

    expect(
      await screen.findByRole("heading", { name: "Batom Matte" })
    ).toBeVisible()
    expect(app.router.state.location.pathname).toMatch(/^\/produtos\//)
  })
})
