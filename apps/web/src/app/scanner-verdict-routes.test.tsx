import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import {
  BARCODE,
  preloadInventoryRoutes,
  typeInScanner,
} from "@/testing/inventory-fixtures"
import {
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

// Every screen that keeps reading says apart what it took from what it
// refused (2026-12-27: a refused label looked like an accepted one).

beforeAll(async () => {
  await Promise.all([preloadSalesRoutes(), preloadInventoryRoutes()])
})

/** Kaiak: 2 in Natal (one on its way to Janduís), 1 in Janduís. */
function stocked() {
  const session = salesSession({
    permissions: ["stock.manage", "catalog.manage", "sales.create"],
  })
  session.inventory
    .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 2 })
    .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
  const [natal = "", sent = ""] = session.inventory.unitCodes("Natal")
  const [janduis = ""] = session.inventory.unitCodes("Janduís")
  session.inventory
    .withCount({ id: "c-1", store: "Natal" })
    .withTransfer({ id: "t-1", from: "Natal", to: "Janduís", codes: [sent] })
  return { session, natal, sent, janduis }
}

type Stock = ReturnType<typeof stocked>

type Screen = {
  name: string
  url: string
  button: string
  scanner: string
  good: (stock: Stock) => string
  bad: (stock: Stock) => string
  why: RegExp
}

const SCREENS: Screen[] = [
  {
    name: "Nova venda",
    url: "/vendas/nova",
    button: "Ler etiquetas",
    scanner: "Ler etiquetas",
    good: ({ natal }) => natal,
    bad: ({ janduis }) => janduis,
    why: /está em outra loja\. Não entrou na venda\./,
  },
  {
    name: "Nova transferência",
    url: "/estoque/transferencias/nova",
    button: "Ler etiquetas",
    scanner: "Ler etiquetas",
    good: ({ natal }) => natal,
    bad: ({ janduis }) => janduis,
    why: /está em outra loja\. Tire da lista\./,
  },
  {
    name: "Dar baixa em várias",
    url: "/estoque/baixa",
    button: "Ler etiquetas",
    scanner: "Ler etiquetas",
    good: ({ natal }) => natal,
    bad: ({ janduis }) => janduis,
    why: /está em outra loja\. Tire da lista\./,
  },
  {
    name: "Receber unidades",
    url: "/estoque/transferencias/t-1",
    button: "Receber unidades",
    scanner: "Receber unidades",
    good: ({ sent }) => sent,
    bad: ({ janduis }) => janduis,
    why: /não faz parte desta transferência/,
  },
  {
    name: "Contagem",
    url: "/estoque/contagens/c-1",
    button: "Ler etiquetas",
    scanner: "Contar estoque",
    good: ({ natal }) => natal,
    bad: () => "2222222",
    why: /Nenhuma unidade com a etiqueta/,
  },
  {
    name: "Dar entrada",
    url: "/estoque/entrada",
    button: "Escanear",
    scanner: "Escanear produtos",
    good: () => BARCODE.kaiak25,
    bad: () => BARCODE.unknown,
    why: /Sem cadastro/,
  },
]

function mark(scanner: HTMLElement) {
  return scanner.querySelector('[data-slot="verdict-mark"]')
}

describe.each(SCREENS)("$name", (at) => {
  it("marks a refused read apart from an accepted one, with the reason", async () => {
    const stock = stocked()
    const app = openSales(at.url, "phone", stock.session)
    await app.user.click(await screen.findByRole("button", { name: at.button }))
    const scanner = await screen.findByRole("dialog", { name: at.scanner })
    expect(mark(scanner)).toBeNull()

    await typeInScanner(app.user, at.scanner, at.good(stock))
    await waitFor(() =>
      expect(mark(scanner)).toHaveAttribute("data-verdict", "accepted")
    )

    await typeInScanner(app.user, at.scanner, at.bad(stock))
    expect(await within(scanner).findByText(at.why)).toBeVisible()
    expect(mark(scanner)).toHaveAttribute("data-verdict", "refused")
  })
})
