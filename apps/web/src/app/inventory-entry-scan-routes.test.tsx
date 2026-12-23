import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  addUnits,
  entryDraftKey,
  MAX_ENTRY_ITEMS,
  newEntryDraft,
} from "@/features/inventory/utils/entry-draft"
import { findToast } from "@/testing/find-toast"
import {
  ANA_ID,
  BARCODE,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  STORE,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(preloadInventoryRoutes)

const SCANNER = "Escanear produtos"
const KAIAK_25 = {
  id: "v-kaiak-25",
  label: "25 ml",
  product: { id: "p-kaiak", name: "Kaiak", brand: null },
}

function natalSession(options: Parameters<typeof inventorySession>[0] = {}) {
  return inventorySession({ stores: ["Natal"], ...options })
}

async function openScanner(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  return screen.findByRole("dialog", { name: SCANNER })
}

async function scan(user: UserEvent, ...codes: string[]) {
  const scanner = await openScanner(user)
  for (const code of codes) await typeInScanner(user, SCANNER, code)
  return scanner
}

async function closeScanner(user: UserEvent) {
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

describe.each<Device>(["phone", "desktop"])(
  "Dar entrada: scanning (%s)",
  (device) => {
    it("shows the running tally and the last product under the camera", async () => {
      const app = openInventory("/estoque/entrada", device, natalSession())

      const scanner = await scan(app.user, BARCODE.kaiak25, BARCODE.sabonete)
      expect(await within(scanner).findByText("Sabonete: 1 un.")).toBeVisible()
      expect(within(scanner).getByText("2 unidades na entrada")).toBeVisible()

      await typeInScanner(app.user, SCANNER, BARCODE.kaiak25)
      expect(
        await within(scanner).findByText("Kaiak · 25 ml: 2 un.")
      ).toBeVisible()
      expect(within(scanner).getByText("3 unidades na entrada")).toBeVisible()
    })

    it("pins Escanear next to Revisar entrada", async () => {
      openInventory("/estoque/entrada", device, natalSession())

      const scanButton = await screen.findByRole("button", { name: "Escanear" })
      const review = screen.getByRole("button", { name: "Revisar entrada" })
      expect(scanButton.parentElement).toBe(review.parentElement)
    })
  }
)

describe("Dar entrada: codes no product has", () => {
  it("keeps scanning, and a code read right behind an unknown one still counts", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    const scanner = await openScanner(app.user)
    // The unknown code's lookup is still out when Kaiak is read: before,
    // the miss closed the scanner and the queued Kaiak was dropped.
    const release = app.session.catalog.hold("barcode")
    await typeInScanner(app.user, SCANNER, BARCODE.unknown)
    await typeInScanner(app.user, SCANNER, BARCODE.kaiak25)
    release()

    expect(
      await within(scanner).findByText("Kaiak · 25 ml: 1 un.")
    ).toBeVisible()
    expect(
      within(scanner).getByText("1 unidade na entrada · 1 sem cadastro")
    ).toBeVisible()
    await typeInScanner(app.user, SCANNER, BARCODE.unknown)
    expect(
      await within(scanner).findByText(
        `Sem cadastro: ${BARCODE.unknown} — separe este item`
      )
    ).toBeVisible()
    await closeScanner(app.user)

    expect(screen.getByRole("article", { name: "Kaiak · 25 ml" })).toBeVisible()
    const missed = screen.getByRole("region", { name: "Sem cadastro (1)" })
    expect(within(missed).getByText("lido 2 vezes")).toBeVisible()
  })

  it("keeps Sem cadastro across a reload, and lets her take a code off", async () => {
    const session = natalSession()
    const first = openInventory("/estoque/entrada", "desktop", session)
    await scan(first.user, BARCODE.unknown)
    await screen.findByText(
      `Sem cadastro: ${BARCODE.unknown} — separe este item`
    )
    await closeScanner(first.user)
    cleanup()

    const again = openInventory("/estoque/entrada", "desktop", session)
    const missed = await screen.findByRole("region", {
      name: "Sem cadastro (1)",
    })
    await again.user.click(
      within(missed).getByRole("button", {
        name: `Tirar ${BARCODE.unknown} da lista`,
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /Sem cadastro/ })).toBeNull()
    )
    expect(localStorage.getItem(entryDraftKey(ANA_ID))).not.toContain(
      BARCODE.unknown
    )
  })

  it("tells a lookup without an answer apart and searches it again", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    app.session.catalog.failWith("barcode", "network")

    const scanner = await scan(app.user, BARCODE.kaiak25)
    expect(
      await within(scanner).findByText(
        new RegExp(`^Não deu para buscar ${BARCODE.kaiak25}: Sem conexão`)
      )
    ).toBeVisible()
    await closeScanner(app.user)
    expect(screen.queryByRole("region", { name: /Sem cadastro/ })).toBeNull()
    const failed = screen.getByRole("region", {
      name: "Não deu para buscar (1)",
    })

    app.session.catalog.recover("barcode")
    await app.user.click(
      within(failed).getByRole("button", { name: "Buscar de novo" })
    )

    const card = await screen.findByRole("article", { name: "Kaiak · 25 ml" })
    expect(within(card).getByLabelText("Quantidade")).toHaveValue("1")
    expect(
      screen.queryByRole("region", { name: /Não deu para buscar/ })
    ).toBeNull()
  })

  it("says the codes left out at the review and keeps them for the next entry", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    await scan(app.user, BARCODE.sabonete, BARCODE.unknown)
    await screen.findByText(
      `Sem cadastro: ${BARCODE.unknown} — separe este item`
    )
    await closeScanner(app.user)
    const card = screen.getByRole("article", { name: "Sabonete" })
    await app.user.type(within(card).getByLabelText("Custo por unidade"), "5")
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )

    expect(await screen.findByText("1 código lido fica de fora")).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Registrar entrada" })
    )
    await findToast("Entrada registrada: 1 unidade")
    cleanup()

    openInventory("/estoque/entrada", "phone", app.session)
    expect(
      await screen.findByRole("region", { name: "Sem cadastro (1)" })
    ).toBeVisible()
    expect(screen.queryByRole("article")).toBeNull()
  })

  it("says the entry is full instead of dropping the 101st product", async () => {
    const [line] = addUnits(newEntryDraft(), KAIAK_25, 1, { id: "l" }).items
    const items = Array.from({ length: MAX_ENTRY_ITEMS }, (_, i) => ({
      ...line,
      id: `l${i}`,
    }))
    const draft = { ...newEntryDraft(), storeId: STORE.natal, items }
    localStorage.setItem(entryDraftKey(ANA_ID), JSON.stringify(draft))
    const app = openInventory("/estoque/entrada", "phone", natalSession())

    expect(await screen.findByText("Entrada cheia")).toBeVisible()
    const scanner = await scan(app.user, BARCODE.sabonete)
    expect(
      await within(scanner).findByText(/A entrada chegou a 100 itens/)
    ).toBeVisible()
  })
})
