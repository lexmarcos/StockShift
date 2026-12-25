import { screen, waitFor } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import type { Device } from "@/testing/render-app"
import {
  busyCompany,
  emptyCompany,
  linksUnder,
  onReportsDay,
  openReport,
  preloadReportRoutes,
  REPORT_READERS,
} from "@/testing/report-fixtures"
import { OWNER_PERMISSIONS, salesSession } from "@/testing/sales-fixtures"

// The summary on "Início", and the ways to the reports from Vendas and
// Estoque.

beforeAll(preloadReportRoutes)
onReportsDay()

const DEVICES: Device[] = ["phone", "desktop"]
const { managerWithoutCosts } = REPORT_READERS

function dayButtons() {
  return ["Dar entrada", "Nova venda"].map((name) =>
    screen.getByRole("link", { name })
  )
}

describe.each(DEVICES)("the summary on Início (%s)", (device) => {
  it("shows today, the month and what needs attention, each opening its report", async () => {
    openReport("/", { device })

    const month = await screen.findByRole("link", { name: /^Este mês/ })
    expect(month).toHaveTextContent(
      "Este mêsR$ 279,704 vendasLucro das vendas: R$ 114,70"
    )
    expect(month).toHaveAttribute("href", "/relatorios/mes")
    expect(screen.getByText("Hoje").closest("li")).toHaveTextContent(
      "HojeR$ 69,901 venda"
    )
    await waitFor(async () =>
      expect(await linksUnder("Precisa de atenção")).toEqual([
        "Fiado atrasado | R$ 69,90 de 1 pessoa",
        "Vencendo | 2 unidades vencidas, 3 vencem em até 30 dias",
        "Acabando | 1 produto com pouco na loja",
      ])
    )
    for (const [name, href] of [
      [/^Fiado atrasado/, "/relatorios/fiado"],
      [/^Vencendo/, "/relatorios/vencendo"],
      [/^Acabando/, "/relatorios/acabando"],
    ] as const)
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href)
    expect(screen.getByRole("link", { name: "Ver relatórios" })).toBeVisible()
    for (const button of dayButtons()) expect(button).toBeVisible()
  })
})

describe("Início around the summary", () => {
  it("has no profit without costs.view", async () => {
    openReport("/", { session: busyCompany(managerWithoutCosts) })

    expect(
      await screen.findByRole("link", { name: /^Este mês/ })
    ).toHaveTextContent("Este mêsR$ 279,704 vendas")
    expect(document.body).not.toHaveTextContent(/lucro/i)
  })

  it("has no summary, no link and no request for a seller", async () => {
    const session = salesSession({ seller: true })
    openReport("/", { session })

    expect(
      await screen.findByRole("link", { name: "Nova venda" })
    ).toBeVisible()
    expect(screen.queryByText("Hoje")).toBeNull()
    expect(screen.queryByRole("link", { name: "Ver relatórios" })).toBeNull()
    expect(session.sales.requestsTo("monthReport")).toHaveLength(0)
    expect(session.inventory.requestsTo("expiringReport")).toHaveLength(0)
  })

  it("says there is no sale yet, and nothing about attention, in a new company", async () => {
    const { session } = openReport("/", { session: emptyCompany() })

    expect(
      await screen.findByText("Nenhuma venda em dezembro ainda")
    ).toBeVisible()
    expect(screen.getByText("Nenhuma venda ainda")).toBeVisible()
    await waitFor(() =>
      expect(session.sales.requestsTo("runningLow")).toHaveLength(1)
    )
    expect(screen.queryByText("Precisa de atenção")).toBeNull()
    expect(document.body).not.toHaveTextContent("R$")
  })

  it("keeps the two buttons working while it loads", async () => {
    const session = busyCompany()
    const release = [
      session.sales.hold("monthReport"),
      session.sales.hold("fiadoReport"),
      session.sales.hold("runningLow"),
      session.inventory.hold("expiringReport"),
    ]
    const app = openReport("/", { session })

    expect(await screen.findByText("Carregando o resumo")).toBeInTheDocument()
    await app.user.click(screen.getByRole("link", { name: "Nova venda" }))
    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe("/vendas/nova")
    )
    for (const each of release) each()
  })

  it("says in one place that it failed, keeps the rest, and retries what failed", async () => {
    const session = busyCompany()
    session.sales.failWith("monthReport", "network")
    session.sales.failWith("fiadoReport", "network")
    const app = openReport("/", { session })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O resumo não carregou por inteiro."
    )
    for (const button of dayButtons()) expect(button).toBeVisible()
    expect(await linksUnder("Precisa de atenção")).toHaveLength(2)
    // No heading over nothing where the sales would be.
    expect(screen.queryByText("Vendido em Natal")).toBeNull()
    session.sales.recover("monthReport").recover("fiadoReport")
    await app.user.click(screen.getByRole("button", { name: "Tentar de novo" }))
    expect(await screen.findByRole("link", { name: /^Este mês/ })).toBeVisible()
    await waitFor(async () =>
      expect(await linksUnder("Precisa de atenção")).toHaveLength(3)
    )
    expect(screen.queryByRole("alert")).toBeNull()
    expect(session.sales.requestsTo("runningLow")).toHaveLength(1)
  })

  it("has no summary without a store", async () => {
    const session = salesSession({ permissions: REPORT_READERS.owner })
    session.inventory.store.stores.length = 0
    openReport("/", { session, currentStore: null })

    expect(await screen.findByRole("heading", { level: 1 })).toBeVisible()
    expect(screen.queryByRole("link", { name: "Ver relatórios" })).toBeNull()
  })
})

describe("the ways in from Vendas and Estoque", () => {
  it("links the month from the sales, keeping the stores", async () => {
    openReport("/vendas?lojas=todas")

    expect(
      await screen.findByRole("link", { name: "Resumo do mês" })
    ).toHaveAttribute("href", "/relatorios/mes?lojas=todas")
  })

  it("links from the stock what goes with its filter", async () => {
    const app = openReport("/estoque")

    expect(
      await screen.findByRole("link", { name: "O que está acabando" })
    ).toHaveAttribute("href", "/relatorios/acabando")
    await app.user.click(
      screen.getByRole("button", { name: /^Vence em breve/ })
    )
    expect(screen.getByRole("link", { name: "Ver por prazo" })).toHaveAttribute(
      "href",
      "/relatorios/vencendo"
    )
  })

  it("shows neither without reports.view", async () => {
    openReport("/vendas", {
      session: salesSession({ permissions: OWNER_PERMISSIONS }),
    })

    expect(await screen.findByText("Vendas recentes")).toBeVisible()
    expect(screen.queryByRole("link", { name: "Resumo do mês" })).toBeNull()
  })
})
