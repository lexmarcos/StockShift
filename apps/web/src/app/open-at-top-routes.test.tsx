import { screen } from "@testing-library/react"
import { beforeAll, beforeEach, expect, it, vi } from "vitest"

import {
  onReportsDay,
  openReport,
  preloadReportRoutes,
} from "@/testing/report-fixtures"

// jsdom scrolls nothing: these read what the app asks of the window.

beforeAll(preloadReportRoutes)
onReportsDay()

const scrollTo = vi.fn<(x: number, y: number) => void>()
beforeEach(() => {
  scrollTo.mockClear()
  vi.stubGlobal("scrollTo", scrollTo)
  return () => vi.unstubAllGlobals()
})

it("starts a page opened by a link at its top, and leaves going back to the browser", async () => {
  const app = openReport("/relatorios")
  await app.user.click(await screen.findByRole("link", { name: /^Fiado/ }))
  await screen.findByRole("heading", { name: "Fiado" })
  expect(scrollTo.mock.calls).toEqual([[0, 0]])

  await app.router.navigate(-1)
  await screen.findByRole("heading", { name: "Relatórios" })
  expect(scrollTo).toHaveBeenCalledTimes(1)
})

it("stays where she is when a filter changes", async () => {
  const app = openReport("/relatorios/fiado")
  await app.user.click(
    await screen.findByRole("button", { name: "Todas as lojas" })
  )
  expect(app.router.state.location.search).toBe("?lojas=todas")
  expect(scrollTo).not.toHaveBeenCalled()
})
