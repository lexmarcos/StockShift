import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { preloadCatalogRoutes } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(async () => {
  await Promise.all([
    preloadInventoryRoutes(),
    preloadCatalogRoutes(),
    import("@/app/routes/app/home"),
  ])
})

const SCANNER = "Escanear produtos"
const ENTRY_PERMISSIONS = ["stock.manage", "catalog.manage", "costs.view"]

function natalSession(permissions = ENTRY_PERMISSIONS) {
  return inventorySession({ stores: ["Natal"], permissions })
}

function lines(): Array<[string, string]> {
  return screen
    .getAllByRole("article")
    .map((card) => [
      card.getAttribute("aria-label") ?? "",
      within(card).getByLabelText<HTMLInputElement>("Quantidade").value,
    ])
}

async function registerBatom(user: UserEvent) {
  await user.type(await screen.findByLabelText("Nome"), "Batom Matte")
  await user.type(screen.getByLabelText("Preço de venda"), "49,90")
  await user.click(screen.getByRole("button", { name: "Salvar produto" }))
  return findToast("Produto cadastrado")
}

async function closeScanner(user: UserEvent) {
  const scanner = await screen.findByRole("dialog", { name: SCANNER })
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

describe.each<Device>(["phone", "desktop"])(
  "Dar entrada from the Produtos tab (%s)",
  (device) => {
    it("the saved toast's “Dar entrada” puts the new product in the entry once", async () => {
      const app = openInventory("/produtos/novo", device, natalSession())
      const toast = await registerBatom(app.user)
      const action = within(
        toast.closest("[data-slot=toast]") ?? document.body
      ).getByRole("button", { name: "Dar entrada" })

      await app.user.click(action)

      expect(
        await screen.findByRole("article", { name: "Batom Matte" })
      ).toBeVisible()
      expect(app.router.state.location.pathname).toBe("/estoque/entrada")
      expect(lines()).toEqual([["Batom Matte", "1"]])
    })

    it("the product page's “Dar entrada” adds the variation once and opens the entry", async () => {
      const app = openInventory("/produtos/p-kaiak", device, natalSession())

      await app.user.click(
        await screen.findByRole("button", {
          name: "Dar entrada de Kaiak · 25 ml",
        })
      )
      await screen.findByRole("article", { name: "Kaiak · 25 ml" })
      expect(lines()).toEqual([["Kaiak · 25 ml", "1"]])

      await app.router.navigate("/produtos/p-kaiak")
      await app.user.click(
        await screen.findByRole("button", {
          name: "Dar entrada de Kaiak · 25 ml",
        })
      )
      await screen.findByRole("article", { name: "Kaiak · 25 ml" })
      expect(lines()).toEqual([["Kaiak · 25 ml", "1"]])
    })
  }
)

describe("Dar entrada shortcuts without stock.manage", () => {
  it("offers neither the toast's action nor the product page's button", async () => {
    const app = openInventory(
      "/produtos/novo",
      "phone",
      natalSession(["catalog.manage"])
    )
    const toast = await registerBatom(app.user)
    expect(
      within(toast.closest("[data-slot=toast]") ?? document.body).queryByRole(
        "button",
        { name: "Dar entrada" }
      )
    ).toBeNull()

    await app.router.navigate("/produtos/p-kaiak")
    await screen.findByRole("heading", { name: "Kaiak" })
    expect(screen.queryByRole("button", { name: /^Dar entrada de/ })).toBeNull()
  })
})

describe.each<Device>(["phone", "desktop"])("Início (%s)", (device) => {
  it("offers “Dar entrada” and “Nova venda” to who does both", async () => {
    openInventory(
      "/",
      device,
      natalSession([...ENTRY_PERMISSIONS, "sales.create"])
    )
    expect(
      await screen.findByRole("link", { name: "Dar entrada" })
    ).toHaveAttribute("href", "/estoque/entrada")
    expect(screen.getByRole("link", { name: "Nova venda" })).toHaveAttribute(
      "href",
      "/vendas/nova"
    )
  })

  it("offers only what each permission allows", async () => {
    openInventory("/", device, natalSession(["sales.create"]))
    expect(
      await screen.findByRole("link", { name: "Nova venda" })
    ).toBeVisible()
    expect(screen.queryByRole("link", { name: "Dar entrada" })).toBeNull()

    cleanup()
    openInventory("/", device, natalSession(["stock.manage"]))
    expect(
      await screen.findByRole("link", { name: "Dar entrada" })
    ).toBeVisible()
    expect(screen.queryByRole("link", { name: "Nova venda" })).toBeNull()
  })

  it("offers nothing without a store", async () => {
    openInventory(
      "/",
      device,
      inventorySession({
        stores: [],
        permissions: ["stock.manage", "sales.create"],
      })
    )
    await screen.findByRole("heading", { name: "Acme Distribuidora" })
    expect(screen.queryByRole("link", { name: "Dar entrada" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Nova venda" })).toBeNull()
  })
})

describe("Dar entrada opens the scanner on an empty entry", () => {
  it("from Início, and closing it leaves her on the entry; a reload doesn't reopen it", async () => {
    const app = openInventory("/", "phone", natalSession())
    await app.user.click(
      await screen.findByRole("link", { name: "Dar entrada" })
    )

    await closeScanner(app.user)
    expect(app.router.state.location.pathname).toBe("/estoque/entrada")
    expect(
      screen.getByRole("heading", { name: "Dar entrada", level: 1 })
    ).toBeVisible()
    expect(app.router.state.location.state).toBeNull()

    cleanup()
    openInventory("/estoque/entrada", "phone", app.session)
    await screen.findByRole("button", { name: "Escanear" })
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  })

  it("from Estoque too, but not when the entry already has lines", async () => {
    const app = openInventory("/produtos/p-kaiak", "phone", natalSession())
    await app.user.click(
      await screen.findByRole("button", {
        name: "Dar entrada de Kaiak · 25 ml",
      })
    )
    await screen.findByRole("article", { name: "Kaiak · 25 ml" })

    await app.router.navigate("/estoque")
    await app.user.click(
      await screen.findByRole("link", { name: "Dar entrada" })
    )
    await screen.findByRole("article", { name: "Kaiak · 25 ml" })
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()

    await app.user.click(
      screen.getByRole("button", { name: "Tirar Kaiak · 25 ml da entrada" })
    )
    await app.router.navigate("/estoque")
    await app.user.click(
      await screen.findByRole("link", { name: "Dar entrada" })
    )
    expect(await screen.findByRole("dialog", { name: SCANNER })).toBeVisible()
  })
})
