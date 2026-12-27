import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption } from "@/testing/catalog-fixtures"
import type { Device } from "@/testing/render-app"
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
} from "@/testing/report-fixtures"

// "Marcas e produtos" and "Fiado", 25/12/2026, Ana in Natal (`busyCompany`).

beforeAll(preloadReportRoutes)
onReportsDay()

const RANKING = "/relatorios/marcas-e-produtos"
const FIADO = "/relatorios/fiado"
const ORDER = "Do maior para o menor em"
const { managerWithoutCosts, reportsOnly } = REPORT_READERS

describe("Marcas e produtos", () => {
  it("ranks brands by value; what has no brand says so", async () => {
    openReport(RANKING)

    expect(await rowsOf("Marcas mais vendidas")).toEqual([
      "Natura | R$ 269,80 | 4 unidades · lucro R$ 109,80",
      "Sem marca | R$ 9,90 | 1 unidade · lucro R$ 4,90",
    ])
    // 5 units in all: enough to say how much of the price stays.
    expect(figure("Total vendido")).toBe(
      "R$ 279,70 5 unidades · lucro R$ 114,70 (41% do vendido)"
    )
  })

  it("ranks products, each opening its stock", async () => {
    const app = openReport(`${RANKING}?mes=2026-11`)
    await screen.findByRole("list", { name: "Marcas mais vendidas" })
    await app.user.click(screen.getByRole("button", { name: "Produtos" }))

    expect(await rowsOf("Produtos mais vendidos")).toEqual([
      "Kaiak · 25 ml | R$ 69,90 | Natura · 1 unidade · lucro R$ 29,90",
    ])
    expect(app.router.state.location.search).toBe("?mes=2026-11&ver=produtos")
    await app.user.click(screen.getByRole("link", { name: /^Kaiak/ }))
    expect(app.router.state.location.pathname).toBe(
      "/estoque/variantes/v-kaiak-25"
    )
  })

  it.each<Device>(["phone", "desktop"])(
    "changes the order (%s)",
    async (device) => {
      const app = openReport(RANKING, { device })
      await screen.findByRole("list", { name: "Marcas mais vendidas" })
      await pickOption(app.user, device, ORDER, "Lucro")

      await waitFor(async () =>
        expect((await rowsOf("Marcas mais vendidas"))[0]).toBe(
          "Natura | R$ 109,80 | vendeu R$ 269,80 · 4 unidades"
        )
      )
      expect(app.router.state.location.search).toBe("?ordem=lucro")
    }
  )

  it("never offers nor asks for profit without costs.view", async () => {
    const app = openReport(`${RANKING}?ordem=lucro`, {
      session: busyCompany(managerWithoutCosts),
    })

    expect(await rowsOf("Marcas mais vendidas")).toEqual([
      "Natura | R$ 269,80 | 4 unidades",
      "Sem marca | R$ 9,90 | 1 unidade",
    ])
    const options = within(screen.getByLabelText(ORDER)).getAllByRole("option")
    expect(options.map((option) => option.textContent)).not.toContain("Lucro")
    const [asked] = app.session.sales.requestsTo("salesByBrand")
    expect(asked?.query.get("order_by")).not.toBe("profit")
  })

  it("loads more products", async () => {
    const session = busyCompany()
    session.sales.reports.pageSize = 1
    const app = openReport(`${RANKING}?ver=produtos`, { session })

    expect(await rowsOf("Produtos mais vendidos")).toHaveLength(1)
    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))
    await waitFor(async () =>
      expect(await rowsOf("Produtos mais vendidos")).toHaveLength(2)
    )
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull()
  })

  it("says what will be here in a month without sales", async () => {
    openReport(RANKING, { session: emptyCompany() })

    expect(
      await screen.findByText("Nenhuma venda em dezembro de 2026")
    ).toBeVisible()
    expect(screen.queryByText("Total vendido")).toBeNull()
  })

  it("retries after a failure", async () => {
    const session = busyCompany()
    session.sales.failWith("salesByBrand", { status: 500 })
    const app = openReport(RANKING, { session })
    const retry = await screen.findByRole("button", { name: "Tentar de novo" })
    session.sales.recover("salesByBrand")
    await app.user.click(retry)
    expect(await rowsOf("Marcas mais vendidas")).toHaveLength(2)
  })
})

/** Maria is 5 days late; João owes from `firstDue` on, without a phone. */
function twoDebtors(permissions?: string[], firstDue = "2026-12-30") {
  const session = busyCompany(permissions)
  const [code = ""] = session.inventory.unitCodes("Janduís")
  session.sales
    .withCustomer({ id: "c-joao", name: "João Lima", phone: null })
    .withSale({
      store: "Janduís",
      codes: [code],
      customerId: "c-joao",
      payments: [
        {
          method: "fiado",
          amount_cents: 13990,
          installments: { count: 2, first_due_on: firstDue },
        },
      ],
    })
  return session
}

const WHAT_COUNTS =
  "Entram aqui o fiado vendido no app e as dívidas antigas já registradas. O que ainda está só no papel não aparece."

describe("Fiado", () => {
  it("shows what is owed, the late ones first", async () => {
    openReport(`${FIADO}?lojas=todas`, { session: twoDebtors() })

    expect(await rowsOf("Atrasados")).toEqual([
      "Maria Souza | R$ 69,90 | 1 parcela atrasada há 5 dias",
    ])
    expect(await rowsOf("Em dia")).toEqual([
      "João Lima | Deve R$ 139,90 ao todo | Próximo vencimento em 30/12/2026",
    ])
    expect(figure("A receber")).toBe("R$ 209,80")
    expect(figure("Atrasado")).toBe("R$ 69,90")
    expect(figure("Vence nos próximos 7 dias")).toBe(
      "R$ 69,95 De 25/12/2026 a 31/12/2026"
    )
    expect(screen.getByText(WHAT_COUNTS)).toBeVisible()
  })

  it("says an installment due today is due today", async () => {
    openReport(`${FIADO}?lojas=todas`, {
      session: twoDebtors(undefined, "2026-12-25"),
    })

    expect(await rowsOf("Em dia")).toEqual([
      "João Lima | Deve R$ 139,90 ao todo | Próximo vencimento hoje",
    ])
  })

  it("counts old debts, late or without a deadline", async () => {
    const session = twoDebtors()
    session.sales
      .withCustomer({ id: "c-lia", name: "Lia Campos" })
      .withOldDebt({
        customerId: "c-maria",
        store: "Natal",
        amountCents: 5000,
        asOf: "2026-12-01",
        dueOn: "2026-12-10",
      })
      .withOldDebt({
        customerId: "c-lia",
        store: "Natal",
        amountCents: 8000,
        asOf: "2026-12-01",
      })
    openReport(`${FIADO}?lojas=todas`, { session })

    expect(await rowsOf("Atrasados")).toEqual([
      "Maria Souza | R$ 119,90 | Dívida antiga e 1 parcela atrasadas, a mais antiga há 15 dias",
    ])
    expect(await rowsOf("Em dia")).toEqual([
      "João Lima | Deve R$ 139,90 ao todo | Próximo vencimento em 30/12/2026",
      "Lia Campos | Deve R$ 80,00 ao todo | Dívida antiga sem prazo",
    ])
  })

  it("keeps to the current store by default", async () => {
    openReport(FIADO, { session: twoDebtors() })

    expect(await rowsOf("Atrasados")).toHaveLength(1)
    expect(screen.queryByText("João Lima")).toBeNull()
    expect(figure("Vence nos próximos 7 dias")).toMatch(/^Nada /)
  })

  it("opens the account, and a WhatsApp chat with nothing written", async () => {
    const delivery = chatServices()
    const app = openReport(`${FIADO}?lojas=todas`, {
      session: twoDebtors(),
      delivery,
    })
    await app.user.click(
      await screen.findByRole("button", {
        name: "Conversar com Maria Souza no WhatsApp",
      })
    )
    expect(delivery.opener.opened).toEqual(["https://wa.me/5584999990001"])
    expect(
      screen.queryByRole("button", { name: /Conversar com João/ })
    ).toBeNull()

    await app.user.click(screen.getByRole("link", { name: /^Maria Souza/ }))
    expect(app.router.state.location.pathname).toBe("/vendas/clientes/c-maria")
  })

  it("has no link to an account the role can't open", async () => {
    openReport(FIADO, { session: twoDebtors(reportsOnly) })

    expect(await rowsOf("Atrasados")).toHaveLength(1)
    expect(screen.queryByRole("link", { name: /^Maria Souza/ })).toBeNull()
  })

  it("loads more customers", async () => {
    const session = twoDebtors()
    session.sales.reports.pageSize = 1
    const app = openReport(`${FIADO}?lojas=todas`, { session })
    expect(await rowsOf("Atrasados")).toHaveLength(1)
    expect(screen.queryByRole("list", { name: "Em dia" })).toBeNull()

    await app.user.click(screen.getByRole("button", { name: "Carregar mais" }))
    expect(await rowsOf("Em dia")).toHaveLength(1)
  })

  it("says what will be here, and what counts, with no fiado", async () => {
    openReport(FIADO, { session: emptyCompany() })

    expect(await screen.findByText("Ninguém deve fiado")).toBeVisible()
    expect(screen.getByText(WHAT_COUNTS)).toBeVisible()
    expect(figure("A receber")).toBeNull()
  })

  it("retries after a failure", async () => {
    const session = busyCompany()
    session.sales.failWith("fiadoReport", "network")
    const app = openReport(FIADO, { session })
    const retry = await screen.findByRole("button", { name: "Tentar de novo" })
    session.sales.recover("fiadoReport")
    await app.user.click(retry)
    expect(await rowsOf("Atrasados")).toHaveLength(1)
  })
})
