import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import type { Device } from "@/testing/render-app"
import {
  busyCompany,
  linksUnder,
  onReportsDay,
  openReport,
  preloadReportRoutes,
  REPORT_READERS,
} from "@/testing/report-fixtures"
import { OWNER_PERMISSIONS, salesSession } from "@/testing/sales-fixtures"

// The index of the reports, and who sees them.

beforeAll(preloadReportRoutes)
onReportsDay()

const DEVICES: Device[] = ["phone", "desktop"]
const { reportsOnly } = REPORT_READERS
const REPORTS = [
  "/relatorios",
  "/relatorios/mes",
  "/relatorios/marcas-e-produtos",
  "/relatorios/fiado",
  "/relatorios/vencendo",
  "/relatorios/acabando",
  "/relatorios/valor-do-estoque",
  "/relatorios/perdas",
]

describe("Relatórios", () => {
  it("lists every report, with the figures at hand", async () => {
    const app = openReport("/relatorios")

    await waitFor(async () =>
      expect(await linksUnder("Vendas")).toEqual([
        "Resumo do mês | R$ 279,70 vendidos em dezembro",
        "Marcas e produtos | O que mais vendeu no mês",
        "Fiado | R$ 69,90 a receber, R$ 69,90 atrasado",
      ])
    )
    expect(await linksUnder("Estoque")).toEqual([
      "Vencendo | 2 unidades vencidas, 3 vencem em até 30 dias",
      "Acabando | 1 produto com pouco na loja",
      "Valor do estoque | Quanto valem os produtos que estão na loja",
      "Perdas | Avariados, vencidos, perdidos e brindes do mês",
    ])
    await app.user.click(screen.getByRole("button", { name: "Todas as lojas" }))
    expect(screen.getByRole("link", { name: /^Fiado/ })).toHaveAttribute(
      "href",
      "/relatorios/fiado?lojas=todas"
    )
  })

  it("still lists them when a figure fails", async () => {
    const session = busyCompany()
    session.sales.failWith("fiadoReport", "network")
    openReport("/relatorios", { session })

    expect(await linksUnder("Vendas")).toContain(
      "Fiado | Quem deve, quanto e até quando"
    )
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("asks for the first store when there is none", async () => {
    const session = salesSession({ permissions: REPORT_READERS.owner })
    session.inventory.store.stores.length = 0
    openReport("/relatorios/mes", { session, currentStore: null })

    expect(await screen.findByText("Nenhuma loja ainda")).toBeVisible()
    expect(screen.getByRole("link", { name: "Cadastrar loja" })).toBeVisible()
    expect(session.sales.requestsTo("monthReport")).toHaveLength(0)
  })

  it.each(DEVICES)("keeps Início selected (%s)", async (device) => {
    openReport("/relatorios/mes", { device })

    await screen.findByRole("heading", { level: 1, name: "Resumo do mês" })
    const nav = screen.getByRole("navigation", { name: "Seções" })
    expect(
      within(nav).getByRole("link", { current: "page" })
    ).toHaveTextContent("Início")
  })
})

describe("who reads the reports", () => {
  it.each(REPORTS)("%s needs reports.view", async (url) => {
    const session = salesSession({ permissions: OWNER_PERMISSIONS })
    openReport(url, { session })

    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
    expect(
      session.sales.requests.some(({ route }) => /report/i.test(route))
    ).toBe(false)
  })

  it.each(REPORTS)("%s opens for a role with only the reports", async (url) => {
    openReport(url, { session: busyCompany(reportsOnly) })

    expect(await screen.findByRole("heading", { level: 1 })).toBeVisible()
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull())
    expect(screen.queryByRole("alert")).toBeNull()
    expect(document.body).not.toHaveTextContent(/lucro|cust/i)
  })

  it("turns into no access when the permission is taken away meanwhile", async () => {
    const session = busyCompany()
    session.sales.failWith("monthReport", {
      status: 403,
      detail: "missing permission reports.view",
    })
    openReport("/relatorios/mes", { session })

    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
  })
})
