import { cleanup, screen, waitFor, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { entryDraftKey } from "@/features/inventory/utils/entry-draft"
import { findToast } from "@/testing/find-toast"
import {
  ANA_ID,
  BARCODE,
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  sentKeys,
  STORE,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import type { Device } from "@/testing/render-app"

beforeAll(async () => {
  await Promise.all([preloadInventoryRoutes(), preloadLabelChunks()])
})

const SCANNER = "Escanear produtos"

async function scan(user: UserEvent, ...codes: string[]) {
  await user.click(await screen.findByRole("button", { name: "Escanear" }))
  for (const code of codes) await typeInScanner(user, SCANNER, code)
}

async function closeScanner(user: UserEvent) {
  const scanner = screen.getByRole("dialog", { name: SCANNER })
  await user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: SCANNER })).toBeNull()
  )
}

/** A Natal-only session: the store is chosen by itself. */
function natalSession(options: Parameters<typeof inventorySession>[0] = {}) {
  return inventorySession({ stores: ["Natal"], ...options })
}

async function typeCost(user: UserEvent, card: HTMLElement, cost: string) {
  const field = within(card).getByLabelText("Custo por unidade")
  await user.clear(field)
  await user.type(field, cost)
}

describe("Dar entrada", () => {
  it("scans the order, counts repeats, reviews and records it (phone)", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())

    expect(await screen.findByText("Natal")).toBeVisible()
    await scan(app.user, BARCODE.kaiak25, BARCODE.kaiak25, BARCODE.sabonete)
    await closeScanner(app.user)

    const kaiak = screen.getByRole("article", { name: "Kaiak · 25 ml" })
    expect(within(kaiak).getByLabelText("Quantidade")).toHaveValue("2")
    const sabonete = screen.getByRole("article", { name: "Sabonete" })
    await typeCost(app.user, kaiak, "39,90")
    await typeCost(app.user, sabonete, "4,5")
    await app.user.type(within(kaiak).getByLabelText("Lote (opcional)"), "KA77")

    await app.user.click(
      screen.getByRole("button", { name: "Revisar entrada (3 un.)" })
    )
    expect(
      await screen.findByRole("heading", { name: "Revisar entrada" })
    ).toBeVisible()
    expect(screen.getByText("3 unidades")).toBeVisible()
    expect(screen.getByText("R$ 84,30")).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Registrar entrada" })
    )

    expect(await findToast("Entrada registrada: 3 unidades")).toBeVisible()
    const labels = await screen.findByRole("list", {
      name: "Etiquetas de Kaiak · 25 ml",
    })
    expect(within(labels).getAllByRole("link")).toHaveLength(2)
    await app.user.click(
      await screen.findByRole("button", { name: "Imprimir etiquetas" })
    )
    const printing = await screen.findByRole("dialog", {
      name: "Imprimir etiquetas",
    })
    expect(
      await within(printing).findByRole("img", {
        name: /3 etiquetas em 1 folha/,
      })
    ).toBeVisible()
    const [request] = app.session.inventory.requestsTo("createEntry")
    expect(request?.body).toMatchObject({
      store_id: STORE.natal,
      items: [
        {
          variant_id: "v-kaiak-25",
          lot_code: "KA77",
          expires_on: null,
          quantity: 2,
          unit_cost_cents: 3990,
        },
        {
          variant_id: "v-sab",
          lot_code: null,
          quantity: 1,
          unit_cost_cents: 450,
        },
      ],
    })
    expect(app.session.inventory.unitCodes("Natal")).toHaveLength(3)
    expect(localStorage.getItem(entryDraftKey(ANA_ID))).not.toContain(
      "v-kaiak-25"
    )
  })

  it("offers to register a product for a code no product has, keeping the draft", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())

    await scan(app.user, BARCODE.kaiak25, BARCODE.unknown)
    expect(
      await screen.findByText(
        `Sem cadastro: ${BARCODE.unknown} — separe este item`
      )
    ).toBeVisible()
    await closeScanner(app.user)

    const missed = screen.getByRole("region", { name: "Sem cadastro (1)" })
    expect(within(missed).getByText(BARCODE.unknown)).toBeVisible()
    expect(
      within(missed).getByRole("link", { name: "Cadastrar produto" })
    ).toHaveAttribute(
      "href",
      `/produtos/novo?codigo=${BARCODE.unknown}&voltar=entrada`
    )
    expect(screen.getByRole("article", { name: "Kaiak · 25 ml" })).toBeVisible()
  })

  it("only tells someone without catalog.manage to ask for the product", async () => {
    const app = openInventory(
      "/estoque/entrada",
      "phone",
      natalSession({ permissions: ["stock.manage"] })
    )

    await scan(app.user, BARCODE.unknown)
    await screen.findByText(
      `Sem cadastro: ${BARCODE.unknown} — separe este item`
    )
    await closeScanner(app.user)

    expect(screen.getByText(/Peça a quem cadastra produtos/)).toBeVisible()
    expect(screen.queryByRole("link", { name: "Cadastrar produto" })).toBeNull()
  })

  it("finds a product by name and asks which variation came", async () => {
    const app = openInventory("/estoque/entrada", "desktop", natalSession())

    await app.user.click(
      await screen.findByRole("button", { name: "Buscar produto" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Buscar produto" })
    await app.user.type(within(dialog).getByLabelText("Buscar produto"), "kai")
    await app.user.click(
      await within(dialog).findByRole("button", { name: /Kaiak/ })
    )
    await app.user.click(await screen.findByRole("button", { name: "100 ml" }))

    expect(
      await screen.findByRole("article", { name: "Kaiak · 100 ml" })
    ).toBeVisible()
  })

  it("adds a simple product from the search at once", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())

    await app.user.click(
      await screen.findByRole("button", { name: "Buscar produto" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Buscar produto" })
    await app.user.type(within(dialog).getByLabelText("Buscar produto"), "sab")
    await app.user.click(
      await within(dialog).findByRole("button", { name: /Sabonete/ })
    )

    expect(
      await screen.findByRole("article", { name: "Sabonete" })
    ).toBeVisible()
    expect(screen.getAllByRole("article")).toHaveLength(1)
  })

  it("points at what's missing before the review", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    await scan(app.user, BARCODE.sabonete)
    await closeScanner(app.user)

    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )

    expect(
      screen.getByText("Confira os campos marcados em vermelho.")
    ).toBeVisible()
    const cost = screen.getByLabelText("Custo por unidade")
    expect(cost).toHaveAccessibleDescription(/Informe o custo/)
    expect(cost).toHaveFocus()
    expect(app.session.inventory.requestsTo("createEntry")).toHaveLength(0)
  })

  it("warns about a lot that expires soon or already expired", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    await scan(app.user, BARCODE.sabonete)
    await closeScanner(app.user)
    const expiry = screen.getByLabelText("Validade (opcional)")

    await app.user.type(expiry, dayFromToday(12))
    expect(expiry).toHaveAccessibleDescription(
      "Vence em 12 dias: pouco tempo para vender."
    )
    await app.user.clear(expiry)
    await app.user.type(expiry, dayFromToday(-1))
    expect(expiry).toHaveAccessibleDescription(/Este lote já venceu/)
    await app.user.clear(expiry)
    await app.user.type(expiry, dayFromToday(90))
    expect(expiry).not.toHaveAccessibleDescription()
  })

  it("starts on the current store and can go to the other one", async () => {
    const app = openInventory("/estoque/entrada", "phone")
    await scan(app.user, BARCODE.sabonete)
    await closeScanner(app.user)
    await typeCost(
      app.user,
      screen.getByRole("article", { name: "Sabonete" }),
      "5"
    )

    expect(
      screen.getByRole("combobox", { name: "Loja que recebeu" })
    ).toHaveDisplayValue("Natal")

    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Loja que recebeu" }),
      "Janduís"
    )
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    expect(await screen.findByText("Janduís", { selector: "p" })).toBeVisible()
  })

  it("keeps the half-typed entry across a reload", async () => {
    const first = openInventory("/estoque/entrada", "phone", natalSession())
    await scan(first.user, BARCODE.kaiak25)
    await closeScanner(first.user)
    await typeCost(
      first.user,
      screen.getByRole("article", { name: "Kaiak · 25 ml" }),
      "39,90"
    )
    cleanup()

    openInventory("/estoque/entrada", "phone", natalSession())

    const card = await screen.findByRole("article", { name: "Kaiak · 25 ml" })
    expect(within(card).getByLabelText("Custo por unidade")).toHaveValue(
      "39,90"
    )
  })

  it("prefills the cost typed last time for the same product", async () => {
    const session = natalSession()
    const first = openInventory("/estoque/entrada", "phone", session)
    await scan(first.user, BARCODE.sabonete)
    await closeScanner(first.user)
    await typeCost(
      first.user,
      screen.getByRole("article", { name: "Sabonete" }),
      "4,50"
    )
    await first.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    await first.user.click(
      await screen.findByRole("button", { name: "Registrar entrada" })
    )
    await findToast("Entrada registrada: 1 unidade")
    cleanup()

    const second = openInventory("/estoque/entrada", "phone", session)
    await scan(second.user, BARCODE.sabonete)
    await closeScanner(second.user)

    expect(screen.getByLabelText("Custo por unidade")).toHaveValue("4,50")
  })

  it("discards the draft only after confirming", async () => {
    const app = openInventory("/estoque/entrada", "phone", natalSession())
    await scan(app.user, BARCODE.sabonete)
    await closeScanner(app.user)

    await app.user.click(
      screen.getByRole("button", { name: "Descartar entrada" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Descartar esta entrada?",
    })
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancelar" })
      ).toHaveFocus()
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Descartar entrada" })
    )

    await waitFor(() => expect(screen.queryByRole("article")).toBeNull())
  })

  it("is closed to someone without stock.manage", async () => {
    openInventory(
      "/estoque/entrada",
      "phone",
      natalSession({ permissions: [] })
    )

    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
  })
})

async function readyEntry(device: Device) {
  const app = openInventory("/estoque/entrada", device, natalSession())
  await scan(app.user, BARCODE.sabonete)
  await closeScanner(app.user)
  const card = screen.getByRole("article", { name: "Sabonete" })
  await app.user.clear(within(card).getByLabelText("Quantidade"))
  await app.user.type(within(card).getByLabelText("Quantidade"), "4")
  await typeCost(app.user, card, "5")
  await app.user.click(screen.getByRole("button", { name: /Revisar entrada/ }))
  return app
}

describe("Dar entrada: retries never duplicate the entry", () => {
  it("retries with the same key after the answer was lost, and gets the entry once", async () => {
    const app = await readyEntry("phone")
    app.session.inventory.failWith("createEntry", "lost-response")

    await app.user.click(
      await screen.findByRole("button", { name: "Registrar entrada" })
    )
    expect(
      await screen.findByText(
        "Não deu para confirmar se a entrada foi registrada"
      )
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Voltar e editar" })).toBeNull()
    await app.user.click(screen.getByRole("button", { name: "Tentar de novo" }))

    expect(
      await screen.findByRole("button", { name: "Imprimir etiquetas" })
    ).toBeVisible()
    const keys = sentKeys(app.session.inventory, "createEntry")
    expect(keys).toHaveLength(2)
    expect(keys[1]).toBe(keys[0])
    expect(app.session.inventory.store.entries).toHaveLength(1)
    expect(app.session.inventory.unitCodes("Natal")).toHaveLength(4)
  })

  it("keeps the uncertain draft and its key across a reload", async () => {
    const app = await readyEntry("desktop")
    app.session.inventory.failWith("createEntry", "network")
    await app.user.click(
      await screen.findByRole("button", { name: "Registrar entrada" })
    )
    await screen.findByText(
      "Não deu para confirmar se a entrada foi registrada"
    )
    const [sentKey] = sentKeys(app.session.inventory, "createEntry")
    cleanup()
    app.session.inventory.recover("createEntry")

    const again = openInventory("/estoque/entrada", "desktop", app.session)
    await again.user.click(
      await screen.findByRole("button", { name: "Tentar de novo" })
    )

    await screen.findByRole("button", { name: "Imprimir etiquetas" })
    expect(sentKeys(app.session.inventory, "createEntry").at(-1)).toBe(sentKey)
  })

  it("lets her edit after a definite refusal, with a new key", async () => {
    const app = await readyEntry("phone")
    app.session.inventory.failWith("createEntry", {
      status: 409,
      detail: `store ${STORE.natal} is archived; unarchive it before adding stock`,
    })

    await app.user.click(
      await screen.findByRole("button", { name: "Registrar entrada" })
    )
    expect(await screen.findByText(/Esta loja está arquivada/)).toBeVisible()
    app.session.inventory.recover("createEntry")
    await app.user.click(
      screen.getByRole("button", { name: "Voltar e editar" })
    )
    await app.user.click(
      screen.getByRole("button", { name: /Revisar entrada/ })
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Registrar entrada" })
    )

    await screen.findByRole("button", { name: "Imprimir etiquetas" })
    const [first, second] = sentKeys(app.session.inventory, "createEntry")
    expect(second).not.toBe(first)
  })
})
