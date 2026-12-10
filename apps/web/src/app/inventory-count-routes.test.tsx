import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  sentKeys,
  typeInScanner,
} from "@/testing/inventory-fixtures"

beforeAll(preloadInventoryRoutes)

/** Kaiak 25 ml: 3 in Natal, 1 in Janduís; Sabonete: 1 in Natal. */
function stocked() {
  const session = inventorySession()
  session.inventory
    .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 3 })
    .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
    .withStock({ store: "Natal", variantId: "v-sab", quantity: 1 })
  const natal = session.inventory.unitCodes("Natal")
  const janduis = session.inventory.unitCodes("Janduís")
  return { session, natal, janduis }
}

describe("Contar estoque", () => {
  it("opens the count already open in the store instead of a second one (phone)", async () => {
    const { session } = stocked()
    session.inventory.withCount({ id: "c-1", store: "Natal" })
    const app = openInventory("/estoque/contagens", "phone", session)
    expect(
      await screen.findByRole("list", { name: "Em andamento" })
    ).toBeVisible()

    await app.user.click(screen.getByRole("button", { name: "Contar estoque" }))
    const dialog = await screen.findByRole("dialog", { name: "Contar estoque" })
    await app.user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Loja que vai contar" }),
      "Natal"
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Começar contagem" })
    )

    expect(
      await screen.findByRole("heading", { name: "Contagem em Natal" })
    ).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/estoque/contagens/c-1")
    expect(session.inventory.requestsTo("createCount")).toHaveLength(0)
  })

  it("starts a new count with its own key (desktop)", async () => {
    const { session } = stocked()
    const app = openInventory("/estoque/contagens", "desktop", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Contar estoque" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Contar estoque" })
    await pickOption(
      app.user,
      "desktop",
      "Loja que vai contar",
      "Janduís",
      dialog
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Começar contagem" })
    )

    expect(await findToast("Contagem aberta: Janduís")).toBeVisible()
    expect(
      await screen.findByRole("heading", { name: "Contagem em Janduís" })
    ).toBeVisible()
    expect(sentKeys(session.inventory, "createCount")).toHaveLength(1)
    expect(
      within(screen.getByRole("list", { name: "Faltando" })).getByText(
        "1 unidade"
      )
    ).toBeVisible()
  })

  it("follows the 409 to the count someone opened in the meantime (phone)", async () => {
    const { session } = stocked()
    // Opened by someone else after the lookup said none was open.
    session.inventory.failWith("createCount", {
      status: 409,
      detail: "store Natal already has an open count c-9; close it first",
    })
    const app = openInventory("/estoque/contagens", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Contar estoque" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Contar estoque" })
    await app.user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Loja que vai contar" }),
      "Natal"
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Começar contagem" })
    )

    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe("/estoque/contagens/c-9")
    )
  })
})

/** Ana counting Natal (count c-1), the scanner open. */
async function countingNatal(device: "phone" | "desktop") {
  const { session, natal, janduis } = stocked()
  session.inventory.withCount({ id: "c-1", store: "Natal" })
  const app = openInventory("/estoque/contagens/c-1", device, session)
  await app.user.click(
    await screen.findByRole("button", { name: "Ler etiquetas" })
  )
  return { app, session, natal, janduis }
}

describe("A contagem", () => {
  it("keeps the camera open with a running tally; a label read twice counts once (phone)", async () => {
    const { app, session, natal, janduis } = await countingNatal("phone")
    const scanner = await screen.findByRole("dialog", {
      name: "Contar estoque",
    })

    await typeInScanner(app.user, "Contar estoque", natal[0] ?? "")
    expect(await within(scanner).findByText("1 lida · faltam 3")).toBeVisible()
    expect(
      within(scanner).getByText(`${natal[0] ?? ""} conferida · Kaiak · 25 ml`)
    ).toBeVisible()
    await typeInScanner(app.user, "Contar estoque", `SS1:${natal[0] ?? ""}`)
    expect(
      await within(scanner).findByText(`${natal[0] ?? ""} já foi lida`)
    ).toBeVisible()
    await typeInScanner(app.user, "Contar estoque", janduis[0] ?? "")
    expect(
      await within(scanner).findByText(
        `${janduis[0] ?? ""} · Kaiak · 25 ml: Está no estoque de outra loja`
      )
    ).toBeVisible()
    expect(session.inventory.requestsTo("scanCount")).toHaveLength(2)
    await app.user.click(
      within(scanner).getByRole("button", { name: "Fechar" })
    )

    const missing = await screen.findByRole("list", { name: "Faltando" })
    const kaiak = within(missing).getByRole("button", { name: /Kaiak · 25 ml/ })
    expect(kaiak).toHaveTextContent("2 unidades")
    expect(kaiak).toHaveAttribute("aria-expanded", "false")
    await app.user.click(kaiak)
    const labels = screen.getByRole("list", {
      name: "Etiquetas de Kaiak · 25 ml",
    })
    expect(within(labels).getAllByRole("listitem")).toHaveLength(2)
    const unexpected = screen.getByRole("list", { name: "Não esperadas" })
    expect(
      within(unexpected).getByText("Está no estoque de outra loja")
    ).toBeVisible()
  })

  it("says a label no unit has, and never sends a mistyped one (desktop)", async () => {
    const { app, session } = await countingNatal("desktop")
    await typeInScanner(app.user, "Contar estoque", "7K3QX9M")
    await screen.findAllByText(/Nenhuma unidade com a etiqueta 7K3QX9M/)
    await typeInScanner(app.user, "Contar estoque", "7K3QX9A")
    expect(
      await screen.findByText(
        "Código de etiqueta inválido: 7K3QX9A. Leia de novo."
      )
    ).toBeVisible()
    expect(session.inventory.requestsTo("scanCount")).toHaveLength(1)
  })

  it("closes with a write-off of the missing and brings back the rest, focused on Cancelar (desktop)", async () => {
    const { app, session, natal, janduis } = await countingNatal("desktop")
    await typeInScanner(app.user, "Contar estoque", natal[0] ?? "")
    await typeInScanner(app.user, "Contar estoque", janduis[0] ?? "")
    await screen.findByText(/Está no estoque de outra loja/)
    await app.user.keyboard("{Escape}")

    await app.user.click(
      await screen.findByRole("button", { name: "Encerrar contagem" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Encerrar contagem?",
    })
    // Base UI moves the initial focus after the dialog opens.
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancelar" })
      ).toHaveFocus()
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Encerrar contagem" })
    )
    expect(
      within(dialog).getByText(
        "Escolha se as que faltam têm baixa ou continuam no estoque."
      )
    ).toBeVisible()
    await app.user.click(
      within(dialog).getByRole("button", { name: "Dar baixa" })
    )
    await app.user.click(
      within(dialog).getByRole("checkbox", { name: "Trazer para esta loja" })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Encerrar contagem" })
    )

    expect(await findToast("Contagem encerrada")).toBeVisible()
    expect(await screen.findByText(/Encerrada em/)).toBeVisible()
    expect(
      screen.getByText("As que faltaram tiveram baixa por perda.")
    ).toBeVisible()
    expect(screen.getByRole("list", { name: "Faltaram" })).toBeVisible()
    expect(session.inventory.requestsTo("closeCount")[0]?.body).toEqual({
      missing: "write_off",
      bring_here: true,
    })
    expect(session.inventory.unitCodes("Natal", "written_off")).toHaveLength(3)
    expect(session.inventory.unitCodes("Natal")).toEqual(
      expect.arrayContaining([natal[0], janduis[0]])
    )
    expect(screen.queryByRole("button", { name: "Ler etiquetas" })).toBeNull()
  })

  it("keeps the missing in stock when asked (phone)", async () => {
    const { app, session } = await countingNatal("phone")
    await app.user.click(
      within(
        await screen.findByRole("dialog", { name: "Contar estoque" })
      ).getByRole("button", { name: "Fechar" })
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Encerrar contagem" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Encerrar contagem?",
    })
    await app.user.click(within(dialog).getByRole("button", { name: "Manter" }))
    await app.user.click(
      within(dialog).getByRole("button", { name: "Encerrar contagem" })
    )

    expect(await findToast("Contagem encerrada")).toBeVisible()
    await waitFor(() =>
      expect(session.inventory.requestsTo("closeCount")[0]?.body).toEqual({
        missing: "keep",
        bring_here: false,
      })
    )
    expect(session.inventory.unitCodes("Natal")).toHaveLength(4)
  })
})
