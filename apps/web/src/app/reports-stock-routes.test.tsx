import { screen } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import type { InventoryRoute } from "@/testing/fake-inventory-api"
import {
  busyCompany,
  chatServices,
  emptyCompany,
  figure,
  onReportsDay,
  openReport,
  preloadReportRoutes,
  REPORT_READERS,
  rowsOf,
  stocked,
  writtenOffOn,
} from "@/testing/report-fixtures"

// "Vencendo", "Acabando", "Valor do estoque" and "Perdas", 25/12/2026, Ana in
// Natal (`busyCompany`).

beforeAll(preloadReportRoutes)
onReportsDay()

const EXPIRING = "/relatorios/vencendo"
const RUNNING_LOW = "/relatorios/acabando"
const STOCK_VALUE = "/relatorios/valor-do-estoque"
const LOSSES = "/relatorios/perdas"
const { managerWithoutCosts, reportsOnly } = REPORT_READERS

describe("Vencendo", () => {
  it("groups lots by how soon, with cost, leading expired ones to the write-off", async () => {
    openReport(EXPIRING)

    expect(await rowsOf("Vencidos")).toEqual([
      "Sabonete | Vencido em 20/12/2026 | Lote S1 · Natal | 2 un. | custo R$ 10,00",
    ])
    expect(await rowsOf("Vencem em até 30 dias")).toEqual([
      "Sabonete | Vence em 20 dias (14/01/2027) | Lote S2 · Natal | 3 un. | custo R$ 15,00",
    ])
    expect(screen.queryByText("Vencem de 31 a 60 dias")).toBeNull()
    expect(
      screen.getByRole("link", { name: "Dar baixa nos vencidos" })
    ).toHaveAttribute("href", "/estoque/baixa")
  })

  it("hides costs without costs.view, and the write-off without stock.manage", async () => {
    openReport(EXPIRING, { session: busyCompany(reportsOnly) })

    expect(await rowsOf("Vencidos")).toEqual([
      "Sabonete | Vencido em 20/12/2026 | Lote S1 · Natal | 2 un.",
    ])
    expect(document.body).not.toHaveTextContent(/custo/i)
    expect(
      screen.queryByRole("link", { name: "Dar baixa nos vencidos" })
    ).toBeNull()
  })

  it("points out units a payment link holds", async () => {
    const session = busyCompany()
    const { store } = session.inventory
    const lot = store.lots.find((each) => each.code === "S2")
    const held = store.units.find((unit) => unit.lotId === lot?.id)
    session.sales.withLinks().withPaymentLink({
      store: "Natal",
      codes: [held?.code ?? ""],
    })
    openReport(EXPIRING, { session })

    expect((await rowsOf("Vencem em até 30 dias"))[0]).toContain(
      "1 reservada num link de pagamento"
    )
  })

  it("loads more lots, and says which groups still have some", async () => {
    const session = busyCompany()
    session.inventory.reports.pageSize = 1
    const app = openReport(EXPIRING, { session })
    expect(await rowsOf("Vencidos")).toHaveLength(1)
    expect(screen.getByText(/para ver quais são/)).toBeVisible()

    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))
    expect(await rowsOf("Vencem em até 30 dias")).toHaveLength(1)
  })

  it("says nothing expires", async () => {
    openReport(EXPIRING, { session: emptyCompany() })

    expect(
      await screen.findByText("Nada vence nos próximos 90 dias")
    ).toBeVisible()
  })
})

/** The last Kaiak 100 ml of Janduís sold too: low there, as 25 ml is in Natal. */
function lowInBothStores() {
  const session = busyCompany()
  const [one = ""] = session.inventory.unitCodes("Janduís")
  session.sales.withSale({ store: "Janduís", codes: [one] })
  return session
}

describe("Acabando", () => {
  it("states the facts by brand, and opens the product's stock", async () => {
    const session = busyCompany()
    const [big = ""] = stocked(session, {
      store: "Janduís",
      variantId: "v-kaiak-25",
      quantity: 1,
    })
    session.inventory.withTransfer({
      id: "t-1",
      from: "Janduís",
      to: "Natal",
      codes: [big],
    })
    const [last = ""] = session.inventory.unitCodes("Natal")
    writtenOffOn(session, [last], { reason: "lost", day: "2026-12-24" })
    const app = openReport(RUNNING_LOW, { session })

    expect(await rowsOf("Acabando: Natura")).toEqual([
      "Kaiak · 25 ml | Vendeu 5 em 60 dias, tem 1 e 1 a caminho",
    ])
    expect(screen.getByRole("heading", { name: "Natura" })).toBeVisible()
    await app.user.click(screen.getByRole("link", { name: /^Kaiak/ }))
    expect(app.router.state.location.pathname).toBe(
      "/estoque/variantes/v-kaiak-25"
    )
  })

  it("asks for the chosen stores, and brings every page at once", async () => {
    const session = lowInBothStores()
    session.sales.reports.pageSize = 1
    openReport(`${RUNNING_LOW}?lojas=todas`, { session })
    expect(await rowsOf("Acabando: Natura")).toEqual([
      "Kaiak · 100 ml | Janduís: vendeu 2 em 60 dias, não tem mais",
      "Kaiak · 25 ml | Natal: vendeu 5 em 60 dias, tem 2",
    ])
    expect(session.sales.requestsTo("runningLow")).toHaveLength(2)
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull()
  })

  it("copies a brand's list, or sends it on WhatsApp", async () => {
    const delivery = chatServices()
    const app = openReport(`${RUNNING_LOW}?lojas=todas`, {
      session: lowInBothStores(),
      delivery,
    })
    const list =
      "Comprar de novo: Natura\n- Kaiak · 100 ml (Janduís: vendeu 2, não tem mais)\n- Kaiak · 25 ml (Natal: vendeu 5, tem 2)"
    await app.user.click(
      await screen.findByRole("button", { name: "Copiar lista: Natura" })
    )
    expect(
      await screen.findByRole("button", { name: "Lista copiada: Natura" })
    ).toBeVisible()
    expect(await navigator.clipboard.readText()).toBe(list)

    await app.user.click(
      screen.getByRole("button", { name: "Enviar no WhatsApp: Natura" })
    )
    expect(delivery.opener.opened).toEqual([
      `https://wa.me/?text=${encodeURIComponent(list)}`,
    ])
  })

  it("says when a product shows up here", async () => {
    openReport(RUNNING_LOW, { session: emptyCompany() })

    expect(await screen.findByText("Nada acabando")).toBeVisible()
    expect(screen.getByText(/vender 2 ou mais em 60 dias/)).toBeVisible()
  })
})

describe("Valor do estoque", () => {
  it("adds up what can be sold, with expired and incoming apart", async () => {
    const session = busyCompany()
    const [big = ""] = session.inventory.unitCodes("Janduís")
    session.inventory
      .withStorePrice("Natal", "v-sab", 0)
      .withTransfer({ id: "t-1", from: "Janduís", to: "Natal", codes: [big] })
    openReport(STOCK_VALUE, { session })

    // 2 Kaiak at R$ 69,90 and 3 Sabonete whose price in Natal is zero.
    expect(await screen.findByText("Pelo preço de venda")).toBeVisible()
    expect(figure("Pelo preço de venda")).toBe(
      "R$ 139,80 5 unidades para vender"
    )
    expect(figure("Pelo que custou")).toBe("R$ 95,00")
    expect(figure("Vencidos")).toBe(
      "2 unidades custou R$ 10,00 · pelo preço de venda, R$ 0,00"
    )
    expect(figure("A caminho da loja")).toBe(
      "1 unidade custou R$ 80,00 · pelo preço de venda, R$ 139,90"
    )
    expect(
      screen.getByText(/^5 unidades estão com preço R\$ 0,00/)
    ).toBeVisible()
  })

  it("splits by store with all of them, and by brand", async () => {
    openReport(`${STOCK_VALUE}?lojas=todas`)

    expect(await rowsOf("Valor por loja")).toEqual([
      "Janduís | R$ 139,90 | 1 unidade · custou R$ 80,00",
      "Natal | R$ 169,50 | 5 unidades · custou R$ 95,00 · mais 2 vencidas",
    ])
    expect(await rowsOf("Valor por marca")).toEqual([
      "Natura | R$ 279,70 | 3 unidades · custou R$ 160,00",
      "Sem marca | R$ 29,70 | 3 unidades · custou R$ 15,00 · mais 2 vencidas",
    ])
  })

  it("shows only sale prices without costs.view", async () => {
    openReport(STOCK_VALUE, { session: busyCompany(managerWithoutCosts) })

    expect(await screen.findByText("Pelo preço de venda")).toBeVisible()
    expect(document.body).not.toHaveTextContent(/custou/)
    expect(screen.queryByRole("list", { name: "Valor por loja" })).toBeNull()
  })

  it("offers the entry with nothing in stock", async () => {
    openReport(STOCK_VALUE, { session: emptyCompany() })

    expect(await screen.findByText("Nenhuma unidade em estoque")).toBeVisible()
    expect(screen.getByRole("link", { name: "Dar entrada" })).toHaveAttribute(
      "href",
      "/estoque/entrada"
    )
  })
})

/** December: a damaged and a lost Kaiak, a Sabonete as a gift. */
function withLosses(permissions?: string[]) {
  const session = busyCompany(permissions)
  const [k1 = "", k2 = "", soap = ""] = session.inventory.unitCodes("Natal")
  const day = "2026-12-15"
  writtenOffOn(session, [k1], { reason: "damaged", day })
  writtenOffOn(session, [k2], { reason: "lost", day })
  writtenOffOn(session, [soap], { reason: "gift", day })
  return session
}

describe("Perdas", () => {
  it("keeps gifts apart from what was lost", async () => {
    openReport(LOSSES, { session: withLosses() })

    expect(await screen.findByText("Total perdido")).toBeVisible()
    expect(figure("Total perdido")).toBe("R$ 80,00 2 unidades, pelo que custou")
    expect(figure("Avariado")).toBe("1 unidade custo R$ 40,00")
    expect(figure("Vencido")).toBeNull()
    expect(figure("Dado ou usado")).toBe("R$ 5,00 1 unidade, pelo que custou")
    expect(
      screen.getByRole("heading", { name: "Brindes e uso próprio" })
    ).toBeVisible()
  })

  it("counts units without costs.view", async () => {
    openReport(LOSSES, { session: withLosses(managerWithoutCosts) })

    expect(await screen.findByText("Total perdido")).toBeVisible()
    expect(figure("Total perdido")).toBe("2 unidades")
    expect(figure("Avariado")).toBe("1 unidade")
    expect(document.body).not.toHaveTextContent(/cust/)
  })

  it("asks for the days of the month shown", async () => {
    const app = openReport(LOSSES, { session: withLosses() })
    await screen.findByText("Total perdido")
    await app.user.click(
      screen.getByRole("button", { name: "Mês anterior: novembro de 2026" })
    )

    expect(
      await screen.findByText("Nenhuma baixa em novembro de 2026")
    ).toBeVisible()
    const asked = app.session.inventory.requestsTo("lossesReport").at(-1)?.query
    expect(asked?.get("from")).toBe("2026-11-01")
    expect(asked?.get("to")).toBe("2026-11-30")
  })
})

it.each<[string, InventoryRoute, string]>([
  [EXPIRING, "expiringReport", "Vencidos"],
  [STOCK_VALUE, "stockValueReport", "Pelo preço de venda"],
  [LOSSES, "lossesReport", "Nenhuma baixa em dezembro de 2026"],
])("%s retries after a failure", async (url, route, shown) => {
  const session = busyCompany()
  session.inventory.failWith(route, "network")
  const app = openReport(url, { session })
  const retry = await screen.findByRole("button", { name: "Tentar de novo" })
  session.inventory.recover(route)
  await app.user.click(retry)
  expect(await screen.findByText(shown)).toBeVisible()
})

it("Acabando retries after a failure", async () => {
  const session = busyCompany()
  session.sales.failWith("runningLow", { status: 500 })
  const app = openReport(RUNNING_LOW, { session })
  const retry = await screen.findByRole("button", { name: "Tentar de novo" })
  session.sales.recover("runningLow")
  await app.user.click(retry)
  expect(await rowsOf("Acabando: Natura")).toHaveLength(1)
})
