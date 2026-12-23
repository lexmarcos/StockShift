import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import {
  BARCODE,
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import type { Device } from "@/testing/render-app"

beforeAll(async () => {
  await Promise.all([preloadInventoryRoutes(), preloadLabelChunks()])
})

const SCANNER = "Escanear produtos"
const PRINTING = "Imprimir etiquetas"

/**
 * The unit codes on the preview's sheet, in printing order. The default
 * sheet (Pimaco A4249) prints each code on two lines, "7K3" over "QX9M".
 */
async function previewCodes(dialog: HTMLElement): Promise<string[]> {
  const preview = await within(dialog).findByRole("img", {
    name: /etiquetas? em 1 folha/,
  })
  const texts = [...preview.querySelectorAll("text")].map(
    (text) => text.textContent ?? ""
  )
  const codes: string[] = []
  texts.forEach((text, index) => {
    const next = texts[index + 1] ?? ""
    if (/^[0-9A-Z]{3}$/.test(text) && /^[0-9A-Z]{4}$/.test(next))
      codes.push(text + next)
  })
  return codes
}

async function closePrinting(user: UserEvent, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: PRINTING })).toBeNull()
  )
}

/** Kaiak 25 ml ×2 and a Sabonete, recorded through the entry screen. */
async function recordTwoLines(device: Device) {
  const session = inventorySession({ stores: ["Natal"] })
  const app = openInventory("/estoque/entrada", device, session)
  await app.user.click(await screen.findByRole("button", { name: "Escanear" }))
  for (const code of [BARCODE.kaiak25, BARCODE.sabonete, BARCODE.kaiak25])
    await typeInScanner(app.user, SCANNER, code)
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await within(scanner).findByText("Kaiak · 25 ml: 2 un.")
  await app.user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
  for (const card of screen.getAllByRole("article"))
    await app.user.type(within(card).getByLabelText("Custo por unidade"), "5")
  await app.user.click(screen.getByRole("button", { name: /Revisar entrada/ }))
  await app.user.click(
    await screen.findByRole("button", { name: "Registrar entrada" })
  )
  const [entry] = session.inventory.store.entries
  if (!entry) throw new Error("the entry wasn't recorded")
  return { app, entry }
}

describe.each<Device>(["phone", "desktop"])(
  "printing an entry (%s)",
  (device) => {
    it("opens the labels once right after recording, all of them in order", async () => {
      const { app, entry } = await recordTwoLines(device)

      const dialog = await screen.findByRole("dialog", { name: PRINTING })
      expect(await previewCodes(dialog)).toEqual(
        entry.items.flatMap((item) => item.unit_codes)
      )
      expect(app.router.state.location.state).toBeNull()
      await closePrinting(app.user, dialog)

      // Back on the same page later (or a reload): it doesn't open again.
      cleanup()
      openInventory(`/estoque/entradas/${entry.id}`, device, app.session)
      expect(
        await screen.findByRole("button", { name: PRINTING })
      ).toBeVisible()
      expect(screen.queryByRole("dialog", { name: PRINTING })).toBeNull()
    })

    it("prints one line's labels only, in the order listed", async () => {
      const { app, entry } = await recordTwoLines(device)
      await closePrinting(
        app.user,
        await screen.findByRole("dialog", { name: PRINTING })
      )
      const kaiak = entry.items.find((item) => item.variant.id === "v-kaiak-25")

      await app.user.click(
        screen.getByRole("button", {
          name: "Imprimir 2 etiquetas de Kaiak · 25 ml",
        })
      )

      const dialog = await screen.findByRole("dialog", { name: PRINTING })
      expect(await previewCodes(dialog)).toEqual(kaiak?.unit_codes)
      const listed = within(
        screen.getByRole("list", {
          name: "Etiquetas de Kaiak · 25 ml",
          hidden: true,
        })
      )
        .getAllByRole("link", { hidden: true })
        .map((link) => link.textContent)
      expect(await previewCodes(dialog)).toEqual(listed)
      expect(
        screen.getByRole("button", {
          name: "Imprimir 1 etiqueta de Sabonete",
          hidden: true,
        })
      ).toBeInTheDocument()
    })
  }
)

describe.each<Device>(["phone", "desktop"])(
  "printing a unit (%s)",
  (device) => {
    it("prints that unit's label from its page", async () => {
      const session = inventorySession({ stores: ["Natal"] })
      session.inventory.withStock({
        store: "Natal",
        variantId: "v-kaiak-25",
        quantity: 2,
        expiresOn: dayFromToday(200),
      })
      const [, code = ""] = session.inventory.unitCodes("Natal")
      const app = openInventory(`/estoque/unidades/${code}`, device, session)

      await app.user.click(
        await screen.findByRole("button", { name: "Imprimir etiqueta" })
      )

      const dialog = await screen.findByRole("dialog", { name: PRINTING })
      expect(await previewCodes(dialog)).toEqual([code])
    })
  }
)

describe("printing a unit that left the store", () => {
  it("offers no label for a unit on its way to another store", async () => {
    const session = inventorySession()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 1,
    })
    const [code = ""] = session.inventory.unitCodes("Natal")
    session.inventory.withTransfer({
      id: "t-1",
      from: "Natal",
      to: "Janduís",
      codes: [code],
    })
    openInventory(`/estoque/unidades/${code}`, "phone", session)

    expect(
      await screen.findByText(/Em transferência para Janduís/)
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Imprimir etiqueta" })
    ).toBeNull()
  })
})
