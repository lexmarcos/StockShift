import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  savedDraft,
  saveDraft,
} from "@/testing/charge-fixtures"
import { findToast, queryToasts } from "@/testing/find-toast"
import { dayFromToday } from "@/testing/inventory-fixtures"
import {
  openSales,
  preloadSalesRoutes,
  saleKeys,
  spaced,
  type SalesSession,
} from "@/testing/sales-fixtures"
import { companyToday } from "@/utils/expiry"

// A sale on its way when nobody is looking: a reload, a closed screen, a
// key that had already made another sale. 2026-12-27: a draft left mid-send
// stayed open with its used key; changed and finished, it answered with the
// first sale and the second was never recorded.

beforeAll(preloadSalesRoutes)

const PIX = { payments: [{ method: "pix" as const, amount: "" }] }

type App = ReturnType<typeof openSales>

async function press(app: App, name: string) {
  await app.user.click(await screen.findByRole("button", { name }))
}

/** Leaves "Nova venda" by the app's own back link: the page isn't reloaded. */
async function leave(app: App) {
  const [back] = screen.getAllByRole("link", { name: "Vendas" })
  if (!back) throw new Error("no way back to Vendas")
  await app.user.click(back)
}

function soldCodes(session: SalesSession): string[][] {
  return session.sales.sales.sales.map((sale) => sale.lines.map((l) => l.code))
}

function items(): string[] {
  const list = screen.queryByRole("list", { name: "Itens da venda" })
  if (!list) return []
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent)
}

describe("a sale on its way", () => {
  it("is locked on the device before the request goes out, so a reload can only send it again", async () => {
    const { session, kaiak } = chargingSession()
    const draft = saveDraft(session, [kaiak[0]], PIX)
    const answer = session.sales.hold("createSale")
    // Recorded, but a reloaded page never hears it.
    session.sales.failWith("createSale", "lost-response")
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")

    await waitFor(() =>
      expect(session.sales.requestsTo("createSale")).toHaveLength(1)
    )
    expect(savedDraft()).toMatchObject({
      uncertain: true,
      idempotencyKey: draft.idempotencyKey,
      soldOn: companyToday(),
    })
    expect(screen.getByRole("button", { name: "Finalizando" })).toBeDisabled()
    expect(screen.queryByRole("button", { name: /^Tirar/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "Ler etiquetas" })).toBeNull()
    expect(screen.queryByText(/Não deu para confirmar/)).toBeNull()
    cleanup()

    const again = openSales("/vendas/nova", "phone", session)
    expect(
      await screen.findByText(/Não deu para confirmar se a venda foi/)
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Tirar/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "Mudar data" })).toBeNull()
    answer()
    await waitFor(() => expect(session.sales.sales.sales).toHaveLength(1))
    await press(again, "Tentar de novo")

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    const [first, retry] = session.sales
      .requestsTo("createSale")
      .map((request) => request.body)
    expect(retry).toEqual({ ...Object(first), sold_on: companyToday() })
    expect(session.sales.sales.sales).toHaveLength(1)
    expect(savedDraft()).toMatchObject({ uncertain: false, lines: [] })
  })

  it("settles when she left the screen: she hears of it, and the next sale is another one", async () => {
    const { session, kaiak, soap } = chargingSession()
    saveDraft(session, [kaiak[0]], PIX)
    const answer = session.sales.hold("createSale")
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")
    await leave(app)
    await screen.findByRole("heading", { level: 1, name: "Vendas" })
    answer()

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/vendas")
    expect(savedDraft()).toMatchObject({ uncertain: false, lines: [] })
    await press(app, "Ver venda")
    expect(
      await screen.findByRole("heading", {
        name: spaced(`Venda de ${shownBrl(6990)}`),
      })
    ).toBeVisible()

    cleanup()
    saveDraft(session, [soap[0]], {
      ...PIX,
      idempotencyKey: savedDraft()?.idempotencyKey,
    })
    const next = openSales("/vendas/nova", "phone", session)
    await press(next, "Finalizar venda")
    expect(await findToast(`Venda finalizada: ${shownBrl(990)}`)).toBeVisible()
    expect(soldCodes(session)).toEqual([[kaiak[0]], [soap[0]]])
  })

  it("is still on its way when she comes back before the answer, then leaves a clean sale", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], PIX)
    const answer = session.sales.hold("createSale")
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")
    await leave(app)
    await app.user.click(
      await screen.findByRole("link", { name: "Nova venda" })
    )

    expect(
      await screen.findByRole("button", { name: "Finalizando" })
    ).toBeDisabled()
    expect(screen.queryByText(/Não deu para confirmar/)).toBeNull()
    answer()

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    expect(
      await screen.findByRole("button", { name: "Finalizar venda" })
    ).toBeEnabled()
    expect(items()).toEqual([])
    expect(saleKeys(session.sales)).toHaveLength(1)
  })

  it("frees the draft and says why when it is refused after she left", async () => {
    const { session, kaiak } = chargingSession()
    const [code = ""] = kaiak
    const draft = saveDraft(session, [code], PIX)
    const answer = session.sales.hold("createSale")
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")
    await leave(app)
    await screen.findByRole("heading", { level: 1, name: "Vendas" })
    session.inventory.store.unitByCode(code).status = "sold"
    answer()

    expect(
      await findToast(
        `A venda não foi registrada. A unidade ${code} já foi vendida. Ela está em “Nova venda”.`
      )
    ).toBeVisible()
    expect(savedDraft()).toMatchObject({
      uncertain: false,
      lines: [{ code }],
    })
    // Today again, whenever she finishes it.
    expect(savedDraft()?.soldOn).toBeUndefined()
    expect(savedDraft()?.idempotencyKey).not.toBe(draft.idempotencyKey)
  })
})

describe("a retry", () => {
  it.each([401, 429])(
    "stays locked on its key after a %i, which says nothing of the first send",
    async (status) => {
      const { session, kaiak } = chargingSession()
      const draft = saveDraft(session, [kaiak[0]], { ...PIX, uncertain: true })
      session.sales.failWith("createSale", { status })
      const app = openSales("/vendas/nova", "phone", session)
      await press(app, "Tentar de novo")

      await waitFor(() =>
        expect(session.sales.requestsTo("createSale")).toHaveLength(1)
      )
      await waitFor(() => expect(app.queryClient.isMutating()).toBe(0))
      expect(savedDraft()).toMatchObject({
        uncertain: true,
        idempotencyKey: draft.idempotencyKey,
      })
    }
  )

  it("finds its sale when the API's day wasn't the phone's (midnight)", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], PIX)
    session.inventory.onDay(dayFromToday(1))
    session.sales.failWith("createSale", "lost-response")
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")
    await press(app, "Tentar de novo")

    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    expect(session.sales.sales.sales).toHaveLength(1)
  })
})

/** A draft an older version left open with a key that had already made a sale of `sold`. */
function openWithUsedKey(
  session: SalesSession,
  sold: string[],
  codes: string[]
) {
  session.sales.withSale({ id: "sale-first", store: "Natal", codes: sold })
  const [first] = session.sales.sales.sales
  if (!first) throw new Error("the first sale wasn't seeded")
  return saveDraft(session, codes, { ...PIX, idempotencyKey: first.key })
}

describe.each([
  ["refused by the API", false],
  ["answered with the other sale by an API from before the rule", true],
])("a key that had already made another sale, %s", (_, oldApi) => {
  it("says so, shows that sale, keeps the items and sells them with a new key", async () => {
    const { session, kaiak, soap } = chargingSession()
    const [first = ""] = kaiak
    const [code = ""] = soap
    const draft = openWithUsedKey(session, [first], [code])
    session.sales.sales.ignoresOtherRequests = oldApi
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")

    const notice = await screen.findByRole("region", { name: "Venda anterior" })
    expect(notice).toHaveFocus()
    expect(notice).toHaveTextContent(
      /Uma venda anterior de R\$\s69,90 já tinha sido registrada, e o app não tinha avisado\./
    )
    expect(notice).toHaveTextContent(/ainda não foi vendido/)
    expect(
      within(notice).getByRole("link", { name: "Ver venda registrada" })
    ).toHaveAttribute("href", "/vendas/sale-first")
    expect(queryToasts(`Venda finalizada: ${shownBrl(6990)}`)).toEqual([])
    expect(items()).toHaveLength(1)
    expect(soldCodes(session)).toEqual([[first]])

    // The notice outlives a reload; the items go with a key of their own.
    cleanup()
    const again = openSales("/vendas/nova", "phone", session)
    expect(
      await screen.findByRole("region", { name: "Venda anterior" })
    ).toBeVisible()
    await press(again, "Finalizar venda")
    expect(await findToast(`Venda finalizada: ${shownBrl(990)}`)).toBeVisible()
    expect(soldCodes(session)).toEqual([[first], [code]])
    const keys = saleKeys(session.sales)
    expect(keys[0]).toBe(draft.idempotencyKey)
    expect(keys[1]).not.toBe(draft.idempotencyKey)
    expect(savedDraft()?.earlier).toBeUndefined()
  })

  it("takes off what that sale had sold, so nothing is sold twice", async () => {
    const { session, kaiak } = chargingSession()
    const [first = "", second = ""] = kaiak
    openWithUsedKey(session, [first], [first, second])
    session.sales.sales.ignoresOtherRequests = oldApi
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")

    expect(
      await screen.findByText(
        "1 item desta lista já foi vendido nela e saiu daqui."
      )
    ).toBeVisible()
    expect(savedDraft()?.lines.map((line) => line.code)).toEqual([second])
    await press(app, "Finalizar venda")
    expect(await findToast(`Venda finalizada: ${shownBrl(6990)}`)).toBeVisible()
    expect(soldCodes(session)).toEqual([[first], [second]])
  })

  it("leaves a clean sale when it had sold them all, until she says she saw it", async () => {
    const { session, kaiak } = chargingSession()
    const [first = ""] = kaiak
    openWithUsedKey(session, [first], [first])
    // The same item, but paid another way: not the same sale.
    const [sale] = session.sales.sales.sales
    if (sale) sale.payments = [{ method: "cash", amount_cents: 6990 }]
    session.sales.sales.ignoresOtherRequests = oldApi
    const app = openSales("/vendas/nova", "phone", session)
    await press(app, "Finalizar venda")

    expect(
      await screen.findByText("Não falta vender nenhum item desta tela.")
    ).toBeVisible()
    expect(items()).toEqual([])
    await press(app, "Entendi")
    expect(screen.queryByRole("region", { name: "Venda anterior" })).toBeNull()
    expect(savedDraft()?.earlier).toBeUndefined()
    expect(soldCodes(session)).toEqual([[first]])
  })
})
