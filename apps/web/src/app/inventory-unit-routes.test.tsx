import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption } from "@/testing/catalog-fixtures"
import { withWrongCheck } from "@/testing/fake-inventory-rules"
import { findToast } from "@/testing/find-toast"
import {
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  sentKeys,
} from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"

beforeAll(preloadInventoryRoutes)

const DEVICES: Device[] = ["phone", "desktop"]

function stocked(
  options: Parameters<typeof inventorySession>[0] = {},
  lot: { lotCode?: string; expiresOn?: string | null } = {}
) {
  const session = inventorySession(options)
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 2,
    costCents: 3500,
    lotCode: lot.lotCode ?? "KA77",
    expiresOn: lot.expiresOn ?? dayFromToday(200),
  })
  const [code = ""] = session.inventory.unitCodes("Natal")
  return { session, code }
}

describe("unit page", () => {
  it("shows the product, status, price, lot, expiry, cost and history", async () => {
    const { session, code } = stocked()
    session.inventory.withStorePrice("Natal", "v-kaiak-25", 7490)
    openInventory(`/estoque/unidades/${code}`, "phone", session)

    expect(
      await screen.findByRole("heading", { name: "Kaiak · 25 ml" })
    ).toBeVisible()
    const label = screen.getByRole("article", { name: `Etiqueta ${code}` })
    expect(within(label).getByText("Em estoque em Natal")).toBeVisible()
    expect(within(label).getByText("R$ 74,90")).toBeVisible()
    expect(within(label).getByText("KA77")).toBeVisible()
    expect(within(label).getByText("R$ 35,00")).toBeVisible()
    expect(screen.getByText("Entrada · Natal")).toBeVisible()
    expect(screen.getByRole("link", { name: "Ver entrada" })).toBeVisible()
  })

  it("says an expired unit is expired, in words, and how it leaves", async () => {
    const { session, code } = stocked({}, { expiresOn: dayFromToday(-3) })
    openInventory(`/estoque/unidades/${code}`, "phone", session)

    expect(
      await screen.findByText(/^Vencido em /, { selector: "div" })
    ).toBeVisible()
    expect(screen.getByText(/Só sai do estoque por baixa/)).toBeVisible()
  })

  it("answers Não encontrado for a unit in a store she doesn't reach", async () => {
    const { session, code } = stocked({ owner: false, memberOf: ["Janduís"] })
    openInventory(`/estoque/unidades/${code}`, "phone", session)

    expect(
      await screen.findByRole("heading", { name: "Não encontrado" })
    ).toBeVisible()
  })

  it("doesn't ask the API about a code with a wrong check character", async () => {
    const { session, code } = stocked()
    openInventory(`/estoque/unidades/${withWrongCheck(code)}`, "phone", session)

    expect(
      await screen.findByRole("heading", { name: "Código inválido" })
    ).toBeVisible()
    expect(session.inventory.requestsTo("unit")).toHaveLength(0)
  })

  it("hides Dar baixa without stock.manage", async () => {
    const { session, code } = stocked({ permissions: [] })
    openInventory(`/estoque/unidades/${code}`, "phone", session)

    await screen.findByRole("heading", { name: "Kaiak · 25 ml" })
    expect(screen.queryByRole("button", { name: "Dar baixa" })).toBeNull()
  })
})

describe.each(DEVICES)("Dar baixa on one unit (%s)", (device) => {
  it("retries a lost answer with the same key and writes the unit off once", async () => {
    const { session, code } = stocked()
    session.inventory.failWith("writeOff", "lost-response")
    const app = openInventory(`/estoque/unidades/${code}`, device, session)
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Dar baixa" })
    await pickOption(app.user, device, "Motivo", "Perdido", dialog)
    const send = within(dialog).getByRole("button", { name: "Dar baixa" })

    await app.user.click(send)
    expect(
      await within(dialog).findByText(
        /Não deu para confirmar se a baixa foi registrada/
      )
    ).toBeVisible()
    await app.user.click(send)

    expect(await findToast(`Baixa registrada: ${code}`)).toBeVisible()
    const [lost, retry] = sentKeys(session.inventory, "writeOff")
    expect(retry).toBe(lost)
    expect(session.inventory.unitCodes(undefined, "written_off")).toEqual([
      code,
    ])
  })

  it("takes the unit out with the reason picked", async () => {
    const { session, code } = stocked()
    const app = openInventory(`/estoque/unidades/${code}`, device, session)

    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Dar baixa" })
    await pickOption(app.user, device, "Motivo", "Avariado", dialog)
    await app.user.click(
      within(dialog).getByRole("button", { name: "Dar baixa" })
    )

    expect(await findToast(`Baixa registrada: ${code}`)).toBeVisible()
    expect(session.inventory.requestsTo("writeOff")[0]?.body).toMatchObject({
      store_id: "store-natal",
      unit_codes: [code],
      reason: "damaged",
      note: null,
    })
    expect(await screen.findByText("Baixa (Avariado) · Natal")).toBeVisible()
    await waitFor(() =>
      expect(
        within(
          screen.getByRole("article", { name: `Etiqueta ${code}` })
        ).getByText("Baixada")
      ).toBeVisible()
    )
  })

  it("needs a reason, and a note for Outro", async () => {
    const { session, code } = stocked()
    const app = openInventory(`/estoque/unidades/${code}`, device, session)
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Dar baixa" })
    const confirm = within(dialog).getByRole("button", { name: "Dar baixa" })

    await app.user.click(confirm)
    expect(within(dialog).getByText("Escolha o motivo da baixa.")).toBeVisible()
    await pickOption(app.user, device, "Motivo", "Outro", dialog)
    await app.user.click(confirm)
    expect(within(dialog).getByText("Escreva o motivo da baixa.")).toBeVisible()
    expect(session.inventory.requestsTo("writeOff")).toHaveLength(0)

    await app.user.type(
      within(dialog).getByLabelText("Observação"),
      "Caiu da prateleira"
    )
    await app.user.click(confirm)
    await findToast(`Baixa registrada: ${code}`)
    expect(session.inventory.requestsTo("writeOff")[0]?.body).toMatchObject({
      reason: "other",
      note: "Caiu da prateleira",
    })
  })
})
