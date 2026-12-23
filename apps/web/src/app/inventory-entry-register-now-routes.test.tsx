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
  await Promise.all([
    preloadInventoryRoutes(),
    preloadCatalogRoutes(),
    import("@/app/routes/inventory/new-entry-product"),
  ])
})

const SCANNER = "Escanear produtos"

function natalSession(permissions?: string[]) {
  return inventorySession({ stores: ["Natal"], permissions })
}

async function scanUnknownTwice(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  await typeInScanner(user, SCANNER, BARCODE.kaiak25)
  await typeInScanner(user, SCANNER, BARCODE.unknown)
  await typeInScanner(user, SCANNER, BARCODE.unknown)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await within(scanner).findByText("1 unidade na entrada · 1 sem cadastro")
  return scanner
}

async function closeScanner(user: UserEvent) {
  const scanner = await screen.findByRole("dialog", { name: SCANNER })
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

describe.each<Device>(["phone", "desktop"])(
  "Cadastrar agora under the camera (%s)",
  (device) => {
    it("registers the product she holds and reopens the scanner once", async () => {
      const app = openInventory("/estoque/entrada", device, natalSession())
      const scanner = await scanUnknownTwice(app.user)

      await app.user.click(
        await within(scanner).findByRole("link", { name: "Cadastrar agora" })
      )
      expect(
        await screen.findByRole("heading", { name: "Produto novo", level: 1 })
      ).toBeVisible()
      expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
      await app.user.type(await screen.findByLabelText("Nome"), "Batom Matte")
      await app.user.type(screen.getByLabelText("Preço de venda"), "49,90")
      await app.user.type(screen.getByLabelText("Custo por unidade"), "24,90")
      await app.user.click(
        screen.getByRole("button", { name: "Cadastrar e incluir na entrada" })
      )

      await findToast("Batom Matte cadastrado: 2 un. na entrada")
      const reopened = await screen.findByRole("dialog", { name: SCANNER })
      expect(within(reopened).getByText("3 unidades na entrada")).toBeVisible()
      await closeScanner(app.user)
      expect(app.router.state.location.pathname).toBe("/estoque/entrada")
      expect(screen.getByRole("article", { name: "Batom Matte" })).toBeVisible()

      // Read once: the history entry loses the state (a browser keeps it
      // through a reload), and a fresh visit doesn't open the camera.
      expect(app.router.state.location.state).toBeNull()
      cleanup()
      openInventory("/estoque/entrada", device, app.session)
      await screen.findByRole("article", { name: "Batom Matte" })
      expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
    })
  }
)

describe("Cadastrar agora without catalog.manage", () => {
  it("isn't offered: the item is set aside as before", async () => {
    const app = openInventory(
      "/estoque/entrada",
      "phone",
      natalSession(["stock.manage", "costs.view"])
    )
    const scanner = await scanUnknownTwice(app.user)
    expect(
      within(scanner).getByText(
        `Sem cadastro: ${BARCODE.unknown} — separe este item`
      )
    ).toBeVisible()
    expect(
      within(scanner).queryByRole("link", { name: "Cadastrar agora" })
    ).toBeNull()
  })
})

describe("Sem cadastro on the entry's page", () => {
  it("comes above the lines, each code's last digits large", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    await scanUnknownTwice(app.user)
    await closeScanner(app.user)

    const missed = screen.getByRole("region", { name: "Sem cadastro (1)" })
    const line = screen.getByRole("article", { name: "Kaiak · 25 ml" })
    expect(
      missed.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(missed).toHaveTextContent(BARCODE.unknown)
    expect(within(missed).getByText(BARCODE.unknown.slice(-4)).tagName).toBe(
      "STRONG"
    )
  })
})
