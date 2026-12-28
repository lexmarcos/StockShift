import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption } from "@/testing/catalog-fixtures"
import { withWrongCheck } from "@/testing/fake-inventory-rules"
import { findToast } from "@/testing/find-toast"
import {
  BARCODE,
  dayFromToday,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  sentKeys,
  typeInScanner,
} from "@/testing/inventory-fixtures"

beforeAll(preloadInventoryRoutes)

/** Kaiak 25 ml in both stores (one lot expired in Janduís), Sabonete in Natal. */
function stockedSession(options: Parameters<typeof inventorySession>[0] = {}) {
  const session = inventorySession(options)
  session.inventory
    .withStock({
      store: "Natal",
      variantId: "v-kaiak-25",
      quantity: 3,
      lotCode: "KA77",
      expiresOn: dayFromToday(12),
    })
    .withStock({
      store: "Janduís",
      variantId: "v-kaiak-25",
      quantity: 1,
      lotCode: "KA70",
      expiresOn: dayFromToday(-2),
    })
    .withStock({
      store: "Natal",
      variantId: "v-sab",
      quantity: 5,
      expiresOn: dayFromToday(300),
    })
  return session
}

function row(name: string): HTMLElement {
  const link = screen.getByRole("link", { name: new RegExp(name) })
  return link
}

describe("Estoque home", () => {
  it("shows every store's stock with the split and the nearest expiry in words", async () => {
    openInventory("/estoque?lojas=todas", "phone", stockedSession())

    const list = await screen.findByRole("list", { name: "Estoque" })
    expect(within(list).getAllByRole("link")).toHaveLength(2)
    const kaiak = row("Kaiak · 25 ml")
    expect(within(kaiak).getByText("4 un.")).toBeVisible()
    expect(within(kaiak).getByText("Janduís 1 · Natal 3")).toBeVisible()
    expect(within(kaiak).getByText(/^Vencido em /)).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Todas as lojas" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("shows only the current store's stock, and the other after a switch", async () => {
    const session = stockedSession()
    const app = openInventory("/estoque", "phone", session)
    await screen.findByRole("list", { name: "Estoque" })
    expect(within(row("Kaiak · 25 ml")).getByText("3 un.")).toBeVisible()
    expect(screen.getByRole("button", { name: "Natal" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Loja atual" }),
      "Janduís"
    )

    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Sabonete/ })).toBeNull()
    )
    expect(within(row("Kaiak · 25 ml")).getByText("1 un.")).toBeVisible()
  })

  it("filters what expires within 60 days (expired included)", async () => {
    const app = openInventory("/estoque", "desktop", stockedSession())
    await screen.findByRole("list", { name: "Estoque" })

    await app.user.click(screen.getByRole("button", { name: /Vence em breve/ }))

    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Sabonete/ })).toBeNull()
    )
    expect(
      screen.getByRole("button", { name: /Vence em breve/ })
    ).toHaveAttribute("aria-pressed", "true")
    expect(row("Kaiak · 25 ml")).toBeVisible()
  })

  it("searches and offers a way back when nothing matches", async () => {
    const app = openInventory("/estoque", "phone", stockedSession())
    await screen.findByRole("list", { name: "Estoque" })

    await app.user.type(screen.getByLabelText("Buscar no estoque"), "perfume")
    expect(await screen.findByText("Nenhum produto encontrado")).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Limpar busca e filtro" })
    )

    expect(await screen.findByRole("list", { name: "Estoque" })).toBeVisible()
    expect(screen.getByLabelText("Buscar no estoque")).toHaveValue("")
  })

  it("loads more with the cursor", async () => {
    const session = stockedSession()
    session.inventory.withOverviewPageSize(1)
    const app = openInventory("/estoque", "phone", session)
    await screen.findByRole("list", { name: "Estoque" })
    expect(
      screen.getAllByRole("link", { name: /Kaiak|Sabonete/ })
    ).toHaveLength(1)

    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))

    await waitFor(() =>
      expect(
        screen.getAllByRole("link", { name: /Kaiak|Sabonete/ })
      ).toHaveLength(2)
    )
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull()
  })

  it("shows a one-store seller only her store, with no store picker", async () => {
    openInventory(
      "/estoque",
      "phone",
      stockedSession({ owner: false, memberOf: ["Janduís"], permissions: [] })
    )

    expect(await screen.findByText("Janduís")).toBeVisible()
    await screen.findByRole("list", { name: "Estoque" })
    expect(screen.queryByRole("combobox", { name: "Loja" })).toBeNull()
    // Her one store is the store shown, not "all": no per-store split.
    expect(screen.queryByText("Janduís 1")).toBeNull()
    expect(within(row("Kaiak · 25 ml")).getByText("1 un.")).toBeVisible()
    expect(screen.queryByRole("link", { name: /Sabonete/ })).toBeNull()
    expect(screen.queryByRole("link", { name: "Dar entrada" })).toBeNull()
    expect(
      screen.queryByRole("link", { name: "Dar baixa em várias" })
    ).toBeNull()
  })

  it("invites creating a store when there's none", async () => {
    openInventory("/estoque", "phone", inventorySession({ stores: [] }))

    expect(await screen.findByText("Nenhuma loja ainda")).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Cadastrar loja" })
    ).toHaveAttribute("href", "/conta/lojas")
  })
})

async function readCode(code: string) {
  const app = openInventory("/estoque", "phone", stockedSession())
  await app.user.click(
    await screen.findByRole("button", { name: "Ler etiqueta" })
  )
  await typeInScanner(app.user, "Ler etiqueta", code)
  return app
}

describe("Entradas", () => {
  it("lists the entries newest first and opens one to print its labels again", async () => {
    const app = openInventory("/estoque", "phone", stockedSession())
    await app.user.click(await screen.findByRole("link", { name: "Entradas" }))

    const list = await screen.findByRole("list", { name: "Entradas" })
    const entries = within(list).getAllByRole("link")
    expect(entries).toHaveLength(3)
    expect(within(entries[0]).getByText("5 unidades")).toBeVisible()
    expect(within(entries[0]).getByText("1 produto")).toBeVisible()
    expect(within(entries[2]).getByText("3 unidades")).toBeVisible()
    await app.user.click(entries[1])

    expect(
      await screen.findByRole("button", { name: "Imprimir etiquetas" })
    ).toBeVisible()
    expect(screen.getByRole("link", { name: /Entradas/ })).toBeVisible()
  })

  it("shows a member only her stores' entries", async () => {
    openInventory(
      "/estoque/entradas",
      "desktop",
      stockedSession({ owner: false, memberOf: ["Janduís"], permissions: [] })
    )

    const list = await screen.findByRole("list", { name: "Entradas" })
    expect(within(list).getAllByRole("link")).toHaveLength(1)
    expect(within(list).getByText(/^Janduís/)).toBeVisible()
  })
})

describe("Ler etiqueta", () => {
  it("opens the unit of one of our labels", async () => {
    const session = stockedSession()
    const [code = ""] = session.inventory.unitCodes("Natal")
    const app = openInventory("/estoque", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiqueta" })
    )
    await typeInScanner(app.user, "Ler etiqueta", `SS1:${code}`)

    expect(
      await screen.findByRole("article", { name: `Etiqueta ${code}` })
    ).toBeVisible()
    expect(app.router.state.location.pathname).toBe(`/estoque/unidades/${code}`)
  })

  it("opens the stock of a product's barcode", async () => {
    const app = await readCode(BARCODE.kaiak25)

    expect(
      await screen.findByRole("article", { name: "Janduís" })
    ).toBeVisible()
    expect(app.router.state.location.pathname).toBe(
      "/estoque/variantes/v-kaiak-25"
    )
  })

  it("says another company's QR isn't ours", async () => {
    await readCode("https://natura.com.br/kaiak")

    expect(await findToast("Esta etiqueta não é do StockShift")).toBeVisible()
  })

  it("catches a label typed with a wrong character", async () => {
    const session = stockedSession()
    const [code = ""] = session.inventory.unitCodes("Natal")
    const app = openInventory("/estoque", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiqueta" })
    )
    await typeInScanner(app.user, "Ler etiqueta", withWrongCheck(code))

    expect(
      await findToast(
        `Código de etiqueta inválido (${withWrongCheck(code)}). Leia de novo ou confira o que digitou.`
      )
    ).toBeVisible()
    expect(session.inventory.requestsTo("unit")).toHaveLength(0)
  })
})

describe("variant stock", () => {
  it("shows the price, units and lots of each store", async () => {
    const session = stockedSession()
    session.inventory.withStorePrice("Janduís", "v-kaiak-25", 7490)
    openInventory("/estoque/variantes/v-kaiak-25", "phone", session)

    const natal = await screen.findByRole("article", { name: "Natal" })
    expect(within(natal).getByText("3 unidades")).toBeVisible()
    expect(within(natal).getByText("R$ 69,90")).toBeVisible()
    expect(within(natal).getByText("Preço padrão")).toBeVisible()
    expect(within(natal).getByText("Lote KA77")).toBeVisible()
    expect(within(natal).getByText("Vence em 12 dias")).toBeVisible()
    const janduis = screen.getByRole("article", { name: "Janduís" })
    expect(within(janduis).getByText("R$ 74,90")).toBeVisible()
    expect(within(janduis).getByText("Preço desta loja")).toBeVisible()
    expect(within(janduis).getByText(/^Vencido em /)).toBeVisible()
  })
})

describe("Dar baixa em várias", () => {
  it("reads several labels once each and takes them out together (desktop)", async () => {
    const session = stockedSession()
    const [first = "", second = ""] = session.inventory.unitCodes("Natal")
    const app = openInventory("/estoque/baixa", "desktop", session)
    await pickOption(app.user, "desktop", "Loja de onde saem", "Natal")

    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", `SS1:${first}`)
    await typeInScanner(app.user, "Ler etiquetas", `SS1:${first}`)
    await typeInScanner(app.user, "Ler etiquetas", second)
    await app.user.keyboard("{Escape}")
    await pickOption(app.user, "desktop", "Motivo", "Vencido")
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 2 unidades" })
    )
    // The lot still has 12 days: leaving as "Vencido" is asked about.
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa mesmo assim" })
    )

    expect(await findToast("Baixa registrada: 2 unidades")).toBeVisible()
    expect(session.inventory.requestsTo("writeOff")[0]?.body).toMatchObject({
      store_id: "store-natal",
      unit_codes: [first, second],
      reason: "expired",
    })
  })

  it("retries a lost answer with the same key, and the next write-off with a new one", async () => {
    const session = stockedSession()
    const [first = "", second = ""] = session.inventory.unitCodes("Natal")
    session.inventory.failWith("writeOff", "lost-response")
    const app = openInventory("/estoque/baixa", "desktop", session)
    await pickOption(app.user, "desktop", "Loja de onde saem", "Natal")
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", first)
    await app.user.keyboard("{Escape}")
    await pickOption(app.user, "desktop", "Motivo", "Perdido")
    const send = await screen.findByRole("button", {
      name: "Dar baixa em 1 unidade",
    })

    await app.user.click(send)
    await screen.findByText(/Não deu para confirmar se a baixa foi registrada/)
    // A label read after the lost answer isn't part of the replayed write-off.
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", second)
    await app.user.keyboard("{Escape}")
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 2 unidades" })
    )
    expect(await findToast("Baixa registrada: 1 unidade")).toBeVisible()
    expect(session.inventory.unitCodes("Natal", "in_stock")).toContain(second)
    expect(await screen.findByText(second)).toBeVisible()
    expect(screen.queryByText(first)).toBeNull()

    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 1 unidade" })
    )
    await waitFor(() =>
      expect(session.inventory.requestsTo("writeOff")).toHaveLength(3)
    )
    const [lost, retry, next] = sentKeys(session.inventory, "writeOff")
    expect(retry).toBe(lost)
    expect(next).not.toBe(lost)
    expect(session.inventory.unitCodes("Natal", "written_off")).toEqual([
      first,
      second,
    ])
  })

  it("answers for the reason that was sent: after a lost answer it can't change", async () => {
    const session = stockedSession()
    const [first = ""] = session.inventory.unitCodes("Natal")
    session.inventory.failWith("writeOff", "network")
    const app = openInventory("/estoque/baixa", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiquetas" })
    )
    await typeInScanner(app.user, "Ler etiquetas", first)
    await app.user.keyboard("{Escape}")
    const reason = screen.getByRole("combobox", { name: "Motivo" })
    await app.user.selectOptions(reason, "Perdido")
    const send = { name: "Dar baixa em 1 unidade" }
    await app.user.click(await screen.findByRole("button", send))
    await screen.findByText(/Não deu para confirmar se a baixa foi registrada/)

    expect(reason).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: `Tirar ${first} da lista` })
    ).toBeNull()
    session.inventory.recover("writeOff")
    await app.user.click(await screen.findByRole("button", send))
    expect(await findToast("Baixa registrada: 1 unidade")).toBeVisible()
    const [lost, retry] = session.inventory
      .requestsTo("writeOff")
      .map((request) => request.body)
    expect(retry).toEqual(lost)
    expect(reason).toBeEnabled()
  })

  it("says what came of it when she left before the answer", async () => {
    const session = stockedSession()
    const [first = ""] = session.inventory.unitCodes("Natal")
    session.inventory.failWith("writeOff", "network")
    const answer = session.inventory.hold("writeOff")
    const app = openInventory("/estoque/baixa", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Ler etiquetas" })
    )
    await typeInScanner(app.user, "Ler etiquetas", first)
    await app.user.keyboard("{Escape}")
    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Motivo" }),
      "Perdido"
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 1 unidade" })
    )
    const [back] = screen.getAllByRole("link", { name: "Estoque" })
    if (back) await app.user.click(back)
    await screen.findByRole("heading", { level: 1, name: "Estoque" })
    answer()

    expect(
      await findToast(
        "Não deu para confirmar a baixa. Abra a unidade para ver se ela ainda está em estoque."
      )
    ).toBeVisible()
  })

  it("marks a unit that can't leave and sends nothing until it's out (phone)", async () => {
    const session = stockedSession()
    const [natal = ""] = session.inventory.unitCodes("Natal")
    const [janduis = ""] = session.inventory.unitCodes("Janduís")
    const app = openInventory("/estoque/baixa", "phone", session)
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: "Loja de onde saem" }),
      "Natal"
    )
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", natal)
    await typeInScanner(app.user, "Ler etiquetas", janduis)
    await app.user.click(
      within(screen.getByRole("dialog", { name: "Ler etiquetas" })).getByRole(
        "button",
        { name: "Fechar" }
      )
    )

    expect(await screen.findByText("Está em outra loja")).toBeVisible()
    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Motivo" }),
      "Perdido"
    )
    await app.user.click(
      screen.getByRole("button", { name: "Dar baixa em 2 unidades" })
    )
    expect(session.inventory.requestsTo("writeOff")).toHaveLength(0)

    await app.user.click(
      screen.getByRole("button", { name: `Tirar ${janduis} da lista` })
    )
    await app.user.click(
      screen.getByRole("button", { name: "Dar baixa em 1 unidade" })
    )
    expect(await findToast("Baixa registrada: 1 unidade")).toBeVisible()
  })

  it("maps the API's 409 to the unit it names", async () => {
    const session = stockedSession()
    const [code = ""] = session.inventory.unitCodes("Natal")
    session.inventory.failWith("writeOff", {
      status: 409,
      detail: `unit ${code} can't be written off: already sold`,
    })
    const app = openInventory("/estoque/baixa", "phone", session)
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: "Loja de onde saem" }),
      "Natal"
    )
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", code)
    await app.user.click(
      within(screen.getByRole("dialog", { name: "Ler etiquetas" })).getByRole(
        "button",
        { name: "Fechar" }
      )
    )
    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Motivo" }),
      "Avariado"
    )
    await app.user.click(
      screen.getByRole("button", { name: "Dar baixa em 1 unidade" })
    )

    expect(
      await screen.findByText(
        `A unidade ${code} não pode sair (já vendida). Tire-a da lista e tente de novo.`
      )
    ).toBeVisible()
    expect(screen.getByText("Já vendida")).toBeVisible()
  })
})
