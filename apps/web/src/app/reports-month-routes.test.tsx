import { screen, waitFor } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import {
  busyCompany,
  cancelledOn,
  emptyCompany,
  figure,
  onReportsDay,
  openReport,
  preloadReportRoutes,
  REPORT_READERS,
  stocked,
  writtenOffOn,
} from "@/testing/report-fixtures"

// "Resumo do mês": 25/12/2026, Ana in Natal (`busyCompany`).

beforeAll(preloadReportRoutes)
onReportsDay()

const MONTH = "/relatorios/mes"
const { managerWithoutCosts } = REPORT_READERS

function pressed(name: string) {
  return screen.getByRole("button", { name })
}

/** The money that came in is only there with the figures. */
function loaded() {
  return screen.findByRole("heading", { name: "Dinheiro que entrou" })
}

describe("the month's figures", () => {
  it("says what was sold and received, with profit and the machine's fees", async () => {
    openReport(MONTH)

    await loaded()
    expect(figure("Vendido")).toBe("R$ 279,70 4 vendas")
    expect(figure("Lucro das vendas")).toBe("R$ 114,70")
    expect(screen.getByText(/taxas da maquininha não estão/)).toBeVisible()
    expect(screen.queryByText(/líquido/i)).toBeNull()

    expect(figure("Recebido")).toBe("R$ 209,80")
    expect(figure("Das vendas")).toBe("R$ 209,80")
    expect(figure("Do fiado")).toBe("R$ 0,00")
    expect(figure("Devolvido")).toBeNull()
    expect(figure("Pix")).toBe("R$ 69,90")
    expect(figure("Dinheiro")).toBe("R$ 9,90")
    expect(figure("Cartão de crédito")).toBe("R$ 130,00")
    expect(figure("Cartão de débito")).toBeNull()
    expect(screen.getByText(/O fiado conta em Vendido/)).toBeVisible()
  })

  it("compares with the same days of the month before, without a verdict", async () => {
    openReport(MONTH)

    const title = await screen.findByRole("heading", { name: "Mês anterior" })
    const section = title.closest("section") ?? document
    expect(section).toHaveTextContent("De 1 a 25 de novembro")
    expect(figure("Vendido", section)).toBe(
      "R$ 69,90 Neste mês, R$ 209,80 a mais"
    )
    expect(figure("Vendas", section)).toBe("1 Neste mês, 3 a mais")
    expect(figure("Lucro das vendas", section)).toBe(
      "R$ 29,90 Neste mês, R$ 84,80 a mais"
    )
  })

  it("leaves profit out, everywhere, without costs.view", async () => {
    openReport(MONTH, { session: busyCompany(managerWithoutCosts) })

    expect(await screen.findByText("Mês anterior")).toBeVisible()
    expect(figure("Vendido")).toBe("R$ 279,70 4 vendas")
    expect(document.body).not.toHaveTextContent(/lucro|custo|maquininha/i)
  })

  it("counts cancelled sales apart, and what was given back", async () => {
    const session = busyCompany()
    cancelledOn(session, "sale-today", "2026-12-25")
    openReport(MONTH, { session })

    await loaded()
    expect(figure("Vendido")).toBe(
      "R$ 209,80 3 vendas1 venda cancelada, fora desta conta"
    )
    expect(figure("Devolvido")).toBe("-R$ 69,90")
    expect(figure("Recebido")).toBe("R$ 139,90")
  })

  it("counts fiado as received only when it is paid", async () => {
    const session = busyCompany()
    session.sales.withCustomerPayment({
      customerId: "c-maria",
      store: "Natal",
      amountCents: 2000,
      method: "pix",
    })
    openReport(MONTH, { session })

    expect(await screen.findByText("Do fiado")).toBeVisible()
    expect(figure("Do fiado")).toBe("R$ 20,00")
    expect(figure("Vendido")).toBe("R$ 279,70 4 vendas")
  })

  it("says a month sold below cost lost money", async () => {
    const session = emptyCompany()
    const codes = stocked(session, {
      store: "Natal",
      variantId: "v-sab",
      quantity: 1,
      costCents: 1490,
    })
    session.sales.withSale({ store: "Natal", codes })
    openReport(MONTH, { session })

    expect(await screen.findByText("Prejuízo nas vendas")).toBeVisible()
    expect(figure("Prejuízo nas vendas")).toBe("R$ 5,00")
    expect(screen.queryByText("Lucro das vendas")).toBeNull()
  })

  it("leads to the month's losses and ranking, keeping stores and month", async () => {
    const session = busyCompany()
    const [code = ""] = session.inventory.unitCodes("Natal")
    writtenOffOn(session, [code], { reason: "damaged", day: "2026-11-10" })
    openReport(`${MONTH}?lojas=todas&mes=2026-11`, { session })

    const losses = await screen.findByRole("link", { name: /^Perdas/ })
    await waitFor(() =>
      expect(losses).toHaveTextContent("1 unidade, R$ 40,00 de custo")
    )
    expect(losses).toHaveAttribute(
      "href",
      "/relatorios/perdas?lojas=todas&mes=2026-11"
    )
    expect(
      screen.getByRole("link", { name: /^Marcas e produtos/ })
    ).toHaveAttribute(
      "href",
      "/relatorios/marcas-e-produtos?lojas=todas&mes=2026-11"
    )
  })
})

describe("the first weeks", () => {
  it("has no comparison yet, and says when it starts", async () => {
    const session = emptyCompany()
    const codes = stocked(session, {
      store: "Natal",
      variantId: "v-sab",
      quantity: 1,
    })
    session.sales.withSale({ store: "Natal", codes, day: "2026-12-10" })
    openReport(MONTH, { session })

    expect(
      await screen.findByText(
        "A primeira venda no app foi em 10/12/2026. A comparação com o mês anterior começa em fevereiro de 2027."
      )
    ).toBeVisible()
    expect(screen.queryByText("Mês anterior")).toBeNull()
  })

  it("says what will fill an empty month instead of zeros", async () => {
    openReport(MONTH, { session: emptyCompany() })

    expect(
      await screen.findByText("Nenhuma venda em dezembro de 2026")
    ).toBeVisible()
    expect(screen.getByText(/Quando você finalizar uma venda/)).toBeVisible()
    expect(document.querySelector("dt")).toBeNull()
    expect(screen.queryByText(/A primeira venda no app/)).toBeNull()
  })
})

describe("the filters", () => {
  it("goes back a month and forward, never past the current one", async () => {
    const app = openReport(MONTH)
    await loaded()
    expect(screen.getByText("dezembro de 2026")).toBeVisible()
    expect(pressed("Próximo mês: janeiro de 2027")).toBeDisabled()

    await app.user.click(pressed("Mês anterior: novembro de 2026"))
    expect(screen.getByText("novembro de 2026")).toBeVisible()
    expect(app.router.state.location.search).toBe("?mes=2026-11")
    expect((await screen.findAllByText(shownBrl(6990)))[0]).toBeVisible()
    expect(figure("Vendido")).toBe("R$ 69,90 1 venda")
    // November is over: compared by name with the whole of October.
    expect(screen.getByText("De outubro")).toBeVisible()
    expect(screen.getAllByText(/^Em novembro, .* a mais$/)).toHaveLength(2)

    await app.user.click(pressed("Próximo mês: dezembro de 2026"))
    expect(app.router.state.location.search).toBe("")
    expect(
      app.session.sales
        .requestsTo("monthReport")
        .map(({ query }) => query.get("month"))
        .slice(0, 2)
    ).toEqual([null, "2026-11"])
  })

  it("adds up every store she reaches with Todas as lojas", async () => {
    const app = openReport(MONTH)
    await loaded()
    await app.user.click(pressed("Todas as lojas"))

    await waitFor(() => expect(figure("Vendido")).toBe("R$ 419,60 5 vendas"))
    expect(app.router.state.location.search).toBe("?lojas=todas")
    const [first, second] = app.session.sales.requestsTo("monthReport")
    expect(first?.query.get("store_id")).toBe("store-natal")
    expect(second?.query.has("store_id")).toBe(false)
  })

  it("ignores a month that isn't one, or hasn't come", async () => {
    openReport(`${MONTH}?mes=2027-05`)

    expect(await screen.findByText("dezembro de 2026")).toBeVisible()
  })
})

it("offers a retry when it doesn't load, and works then", async () => {
  const session = busyCompany()
  session.sales.failWith("monthReport", "network")
  const app = openReport(MONTH, { session })

  const retry = await screen.findByRole("button", { name: "Tentar de novo" })
  session.sales.recover("monthReport")
  await app.user.click(retry)
  await loaded()
})
