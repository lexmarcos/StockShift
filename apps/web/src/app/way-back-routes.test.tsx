import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import {
  onReportsDay,
  openReport,
  preloadReportRoutes,
  rowsOf,
} from "@/testing/report-fixtures"

// The back link returns to the page she came from, as she left it (Ana in
// Natal, `busyCompany`).

beforeAll(preloadReportRoutes)
onReportsDay()

type App = ReturnType<typeof openReport>

/** A link of the page itself: the tab bar has an "Estoque" too. */
async function pageLink(name: RegExp | string) {
  const page = await screen.findByRole("main")
  return within(page).findByRole("link", { name })
}

/**
 * Taps a link once the page has loaded: the page's parts are made anew as
 * their data arrives, and a tap on the link of before goes nowhere.
 */
async function follow(app: App, name: RegExp | string) {
  await pageLink(name)
  await waitFor(() => expect(screen.queryByText(/^Carregando/)).toBeNull())
  await app.user.click(await pageLink(name))
}

function address(app: App): string {
  const { pathname, search } = app.router.state.location
  return `${pathname}${search}`
}

describe("the way back", () => {
  it.each<[string, RegExp | string, string]>([
    ["/relatorios/fiado?lojas=todas", /^Maria Souza/, "Fiado"],
    ["/relatorios/vencendo?lojas=todas", /^Sabonete.*S1/, "Vencendo"],
    ["/relatorios/acabando?lojas=todas", /^Kaiak/, "Acabando"],
    [
      "/relatorios/marcas-e-produtos?mes=2026-11&ver=produtos",
      /^Kaiak/,
      "Marcas e produtos",
    ],
    ["/relatorios/mes?mes=2026-11", /^Perdas/, "Resumo do mês"],
    ["/estoque?lojas=todas", /^Kaiak · 25 ml/, "Estoque"],
    ["/estoque?lojas=todas", "O que está acabando", "Estoque"],
    ["/vendas/clientes", /^Maria Souza/, "Clientes"],
    ["/vendas/atrasados", /^Maria Souza/, "Fiado atrasado"],
    ["/vendas?lojas=todas", "Resumo do mês", "Vendas"],
    ["/", /^Fiado atrasado/, "Início"],
    ["/", /^Este mês/, "Início"],
  ])("%s → %s → %s", async (from, link, label) => {
    const app = openReport(from)
    await follow(app, link)
    await pageLink(label)
    expect(address(app)).not.toBe(from)

    await follow(app, label)
    await pageLink(link)
    expect(address(app)).toBe(from)
    expect(app.router.state.historyAction).toBe("POP")
  })

  it("survives a filter changed on the page", async () => {
    const app = openReport("/")
    await follow(app, /^Fiado atrasado/)
    await app.user.click(
      await screen.findByRole("button", { name: "Todas as lojas" })
    )
    await follow(app, "Início")
    expect(await screen.findByText("Precisa de atenção")).toBeVisible()
    expect(address(app)).toBe("/")
  })

  it("keeps the month from one report to another, through the index", async () => {
    const app = openReport("/relatorios/mes?mes=2026-11")
    await screen.findByRole("heading", { name: "Dinheiro que entrou" })
    await follow(app, "Relatórios")
    expect(
      await screen.findByText("O que mais vendeu em novembro de 2026")
    ).toBeVisible()
    expect(await screen.findByText(/vendidos em novembro/)).toBeVisible()

    await follow(app, /^Marcas e produtos/)
    expect(await rowsOf("Marcas mais vendidas")).toHaveLength(1)
    expect(address(app)).toBe("/relatorios/marcas-e-produtos?mes=2026-11")
  })
})
