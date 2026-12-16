import { cleanup, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import {
  chargeAndComeBack,
  chargingSession,
  openCharging,
  QUESTION,
  saveDraft,
  setPageVisibility,
} from "@/testing/charge-fixtures"
import { queryToasts } from "@/testing/find-toast"
import { preloadSalesRoutes } from "@/testing/sales-fixtures"

beforeAll(async () => {
  await preloadSalesRoutes()
  await import("@/app/routes/sales/charge-return")
})
afterEach(() => {
  setPageVisibility("visible")
  vi.restoreAllMocks()
})

const NSU = "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a"
const DONE = "Pronto. Volte ao StockShift para confirmar a venda."
const ANSWER = "Volte ao StockShift e responda se a cobrança aprovou."

/** What InfinitePay adds besides the four fields: who charged. */
const PRIVATE = {
  user_id: "user-secret",
  access_id: "access-secret",
  handle: "handle-secret",
  merchant_document: "document-secret",
}

function returnUrl(fields: Record<string, string>): string {
  const query = new URLSearchParams({ ...fields, ...PRIVATE })
  return `/retorno-infinitepay?${query.toString()}`
}

/** A charge open in Natal, and the address InfinitePay brings for it. */
function waitingCharge() {
  const { session } = chargingSession()
  session.sales.withCharge({
    store: "Natal",
    amountCents: 6990,
    status: "open",
  })
  const charge = session.sales.charges.latest()
  const fields = {
    order_id: charge.orderRef,
    nsu: NSU,
    aut: "QDSLRR",
    card_brand: "visa",
  }
  return { session, charge, fields }
}

describe("InfinitePay's return page", () => {
  it("without a session, sends exactly the four fields, strips the address and goes nowhere", async () => {
    const { session, charge, fields } = waitingCharge()
    session.auth.endSession()
    const logged = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ]
    const app = openCharging(session, { url: returnUrl(fields) })

    expect(await screen.findByRole("heading", { name: DONE })).toBeVisible()
    expect(app.router.state.location).toMatchObject({
      pathname: "/retorno-infinitepay",
      search: "",
    })
    const sent = session.sales.requestsTo("cardChargeReturn")
    expect(sent.map((request) => request.body)).toEqual([
      {
        order_ref: charge.orderRef,
        nsu: NSU,
        aut: "QDSLRR",
        card_brand: "visa",
      },
    ])
    expect(charge).toMatchObject({ status: "open", codes: { aut: "QDSLRR" } })
    expect(queryToasts("Sua sessão terminou. Entre de novo.")).toHaveLength(0)
    expect(
      screen.getByRole("link", { name: "Continuar neste navegador" })
    ).toHaveAttribute("href", "/vendas/cobrancas")
    const kept = JSON.stringify(Object.entries(window.localStorage))
    for (const secret of [...Object.values(PRIVATE), "QDSLRR"]) {
      expect(kept).not.toContain(secret)
      expect(document.body.textContent).not.toContain(secret)
    }
    for (const spy of logged) expect(spy).not.toHaveBeenCalled()
  })

  it("asks nothing of the API while the address still has the codes", async () => {
    const { session, fields } = waitingCharge()
    const searches: string[] = []
    const app = openCharging(session, { url: returnUrl(fields) })
    const original = window.fetch.bind(window)
    vi.spyOn(window, "fetch").mockImplementation((...args) => {
      searches.push(app.router.state.location.search)
      return original(...args)
    })

    await screen.findByRole("heading", { name: DONE })

    expect(searches.length).toBeGreaterThanOrEqual(2)
    expect(new Set(searches)).toEqual(new Set([""]))
  })

  it.each([
    ["no brand", { card_brand: "" }],
    ["a malformed brand", { card_brand: "visa;<b>" }],
  ])("leaves out %s", async (_, brand) => {
    const { session, charge, fields } = waitingCharge()
    openCharging(session, { url: returnUrl({ ...fields, ...brand }) })

    await screen.findByRole("heading", { name: DONE })

    expect(session.sales.requestsTo("cardChargeReturn")[0]?.body).toEqual({
      order_ref: charge.orderRef,
      nsu: NSU,
      aut: "QDSLRR",
    })
  })

  it.each([
    ["no codes", { order_id: "ss-2222222222222222222" }],
    ["nothing at all", {}],
    [
      "a malformed authorization",
      { order_id: "ss-2222222222222222222", nsu: NSU, aut: "não autorizado" },
    ],
    ["a reference that isn't ours", { order_id: "x", nsu: NSU, aut: "A1" }],
  ])("with %s, sends nothing and says where to answer", async (_, fields) => {
    const { session } = chargingSession()
    const app = openCharging(session, { url: returnUrl(fields) })

    expect(await screen.findByRole("heading", { name: ANSWER })).toBeVisible()
    expect(session.sales.requestsTo("cardChargeReturn")).toHaveLength(0)
    expect(app.router.state.location.search).toBe("")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("doesn't say “Pronto” when InfinitePay warned about something", async () => {
    const { session, fields } = waitingCharge()
    openCharging(session, { url: returnUrl({ ...fields, warning: "x" }) })

    expect(await screen.findByRole("heading", { name: ANSWER })).toBeVisible()
  })

  it("sends the same fields again when the first try didn't get through", async () => {
    const { session, charge, fields } = waitingCharge()
    session.auth.endSession()
    session.sales.failWith("cardChargeReturn", { status: 429 })
    const app = openCharging(session, { url: returnUrl(fields) })
    const retry = await screen.findByRole("button", { name: "Tentar de novo" })
    expect(charge.codes).toBeNull()
    session.sales.recover("cardChargeReturn")

    await app.user.click(retry)

    expect(await screen.findByRole("heading", { name: DONE })).toBeVisible()
    const [first, second] = session.sales.requestsTo("cardChargeReturn")
    expect(second?.body).toEqual(first?.body)
    expect(charge.codes?.aut).toBe("QDSLRR")
  })

  it("in the browser that holds the sale, goes on to the question and never answers it", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    await chargeAndComeBack(openCharging(session))
    const charge = session.sales.charges.latest()
    cleanup()

    const app = openCharging(session, {
      url: returnUrl({ order_id: charge.orderRef, nsu: NSU, aut: "QDSLRR" }),
    })

    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe("/vendas/nova")
    )
    const question = await screen.findByRole("dialog", { name: QUESTION })
    await waitFor(() => expect(question).toHaveTextContent("QDSLRR"))
    expect(charge.status).toBe("open")
    expect(session.sales.requestsTo("approveCardCharge")).toHaveLength(0)
  })
})
