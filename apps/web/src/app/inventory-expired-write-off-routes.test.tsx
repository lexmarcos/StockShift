import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { findToast } from "@/testing/find-toast"
import { typeInScanner } from "@/testing/inventory-fixtures"
import {
  busyCompany,
  onReportsDay,
  openReport,
  preloadReportRoutes,
  rowsOf,
  stocked,
} from "@/testing/report-fixtures"

// From "Vencendo" to the write-off of what expired, and back. 25/12/2026,
// Ana in Natal (`busyCompany`: 2 expired Sabonete there).

beforeAll(preloadReportRoutes)
onReportsDay()

const EXPIRING = "/relatorios/vencendo"
const SCANNER = "Ler etiquetas"
type Session = ReturnType<typeof busyCompany>

/** The labels of `store`'s units in the lot. */
function labelsOf(session: Session, lotCode: string): string[] {
  const { store } = session.inventory
  const lot = store.lots.find((each) => each.code === lotCode)
  return store.units
    .filter((unit) => unit.lotId === lot?.id)
    .map((unit) => unit.code)
}

/** Janduís has an expired one too. */
function expiredInBoth(): Session {
  const session = busyCompany()
  stocked(session, {
    store: "Janduís",
    variantId: "v-kaiak-25",
    quantity: 1,
    lotCode: "J1",
    expiresOn: "2026-12-01",
  })
  return session
}

async function readAndClose(
  app: ReturnType<typeof openReport>,
  codes: readonly string[]
) {
  for (const code of codes) await typeInScanner(app.user, SCANNER, code)
  const scanner = await screen.findByRole("dialog", { name: SCANNER })
  await app.user.click(within(scanner).getByRole("button", { name: "Fechar" }))
}

describe("Dar baixa nos vencidos", () => {
  it("opens with the reason and the scanner ready, and goes back when done", async () => {
    const session = busyCompany()
    const app = openReport(EXPIRING, { session })
    await app.user.click(
      await screen.findByRole("link", { name: "Dar baixa nos vencidos" })
    )
    await readAndClose(app, labelsOf(session, "S1"))
    expect(screen.getByRole("combobox", { name: "Motivo" })).toHaveValue(
      "expired"
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 2 unidades" })
    )

    expect(await findToast("Baixa registrada: 2 unidades")).toBeVisible()
    expect(session.inventory.requestsTo("writeOff")[0]?.body).toMatchObject({
      store_id: "store-natal",
      reason: "expired",
    })
    // "Vencendo" again, without them.
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Vencidos" })).toBeNull()
    )
    expect(await rowsOf("Vencem em até 30 dias")).toHaveLength(1)
    expect(app.router.state.location.pathname).toBe(EXPIRING)
  })

  it("starts in the store that has them, one button for each", async () => {
    const app = openReport(`${EXPIRING}?lojas=todas`, {
      session: expiredInBoth(),
    })
    expect(
      await screen.findByRole("link", {
        name: "Dar baixa nos vencidos de Natal",
      })
    ).toBeVisible()
    await app.user.click(
      screen.getByRole("link", { name: "Dar baixa nos vencidos de Janduís" })
    )
    await readAndClose(app, [])

    expect(
      screen.getByRole("combobox", { name: "Loja de onde saem" })
    ).toHaveValue("store-janduis")
    // The camera doesn't come back with a reload: the request was read once,
    // and the way back is still "Vencendo".
    expect(app.router.state.location.state).toEqual({
      cameFrom: { to: `${EXPIRING}?lojas=todas`, label: "Vencendo" },
    })
    expect(screen.getByRole("link", { name: "Vencendo" })).toBeVisible()
  })

  it("points out a unit that hasn't expired, and asks before it leaves", async () => {
    const session = busyCompany()
    const [good = ""] = labelsOf(session, "S2")
    const [expired = ""] = labelsOf(session, "S1")
    const app = openReport(EXPIRING, { session })
    await app.user.click(
      await screen.findByRole("link", { name: "Dar baixa nos vencidos" })
    )
    await readAndClose(app, [expired, good])
    expect(
      await screen.findByText("Não venceu: vence em 20 dias")
    ).toBeVisible()

    const send = await screen.findByRole("button", {
      name: "Dar baixa em 2 unidades",
    })
    await app.user.click(send)
    const question = await screen.findByRole("dialog", {
      name: "1 unidade não venceu",
    })
    const cancel = within(question).getByRole("button", { name: "Cancelar" })
    expect(cancel).toHaveFocus()
    await app.user.click(cancel)
    expect(session.inventory.requestsTo("writeOff")).toHaveLength(0)

    await app.user.click(send)
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa mesmo assim" })
    )
    expect(await findToast("Baixa registrada: 2 unidades")).toBeVisible()
  })
})

describe("Dar baixa em várias with something missing", () => {
  it("takes her to what is missing, one thing at a time", async () => {
    const session = busyCompany()
    const [label = ""] = labelsOf(session, "S2")
    const app = openReport("/estoque/baixa", { session })
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa" })
    )
    const nothingRead = screen.getByText(
      "Leia a etiqueta de pelo menos uma unidade."
    )
    expect(nothingRead.closest("[data-problem]")).toHaveFocus()

    await app.user.click(screen.getByRole("button", { name: SCANNER }))
    await readAndClose(app, [label])
    await app.user.click(
      await screen.findByRole("button", { name: "Dar baixa em 1 unidade" })
    )
    expect(screen.getByText("Escolha o motivo da baixa.")).toBeVisible()
    expect(screen.getByRole("combobox", { name: "Motivo" })).toHaveFocus()
    expect(session.inventory.requestsTo("writeOff")).toHaveLength(0)
  })
})
