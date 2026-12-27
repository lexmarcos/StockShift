import { act, cleanup, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import {
  answer,
  CHARGE,
  chargeAndComeBack,
  chargingSession,
  findQuestion,
  openCharging,
  QUESTION,
  saveDraft,
  savedDraft,
  setPageVisibility,
  tapLink,
  YES_AND_BACK,
  YES_AND_FINISH,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  preloadSalesRoutes,
  saleKeys,
  spaced,
  spacedPattern,
  type SalesSession,
} from "@/testing/sales-fixtures"

// "Sim, aprovou" also finishes the sale: two requests (approve, then sell)
// behind one tap. Whatever happens to either: no lost charge, no second
// sale, and a next step on screen.

beforeAll(preloadSalesRoutes)
afterEach(() => setPageVisibility("visible"))

const approvals = (session: SalesSession) =>
  session.sales.requestsTo("approveCardCharge").length

async function press(app: ReturnType<typeof openCharging>, name: string) {
  await app.user.click(await screen.findByRole("button", { name }))
}

/** One Kaiak (R$ 69,90) on credit, charged, back at the question. */
async function atTheQuestion() {
  const { session, kaiak, soap } = chargingSession()
  const draft = saveDraft(session, [kaiak[0]])
  const app = openCharging(session)
  const question = await chargeAndComeBack(app)
  const charge = session.sales.charges.latest()
  return { session, kaiak, soap, draft, app, question, charge }
}

/** The sale's page, where the receipt is. */
async function expectSold(session: SalesSession, cents = 6990) {
  await findToast(`Venda finalizada: ${shownBrl(cents)}`)
  expect(
    await screen.findByRole("heading", {
      name: spaced(`Venda de ${shownBrl(cents)}`),
    })
  ).toBeVisible()
  expect(session.sales.sales.sales).toHaveLength(1)
}

describe("“Sim, aprovou” on a sale that lacks nothing", () => {
  it("ends on the sale with its receipt, sent once however many times she taps", async () => {
    const { session, app, question, charge } = await atTheQuestion()

    await app.user.dblClick(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    )

    await expectSold(session)
    expect(
      screen.getByRole("button", { name: "Enviar pelo WhatsApp" })
    ).toBeVisible()
    expect(approvals(session)).toBe(1)
    expect(saleKeys(session.sales)).toHaveLength(1)
    expect(charge.saleId).toBe(session.sales.sales.sales[0]?.id)
    expect(savedDraft()).toMatchObject({ lines: [], uncertain: false })
  })

  it("says it is finishing, with the sale already locked on the device", async () => {
    const { session, app, draft } = await atTheQuestion()
    const release = session.sales.hold("createSale")
    await answer(app, YES_AND_FINISH)

    expect(await screen.findByText("Finalizando a venda…")).toBeVisible()
    expect(savedDraft()).toMatchObject({
      uncertain: true,
      idempotencyKey: draft.idempotencyKey,
      payments: [{ charge: { status: "approved" } }],
    })
    release()
    await expectSold(session)
  })

  it("comes back to the sale when an item was sold meanwhile: the charge stays, and what to do has the focus", async () => {
    const { session, app, kaiak, charge, draft } = await atTheQuestion()
    const [code = "", other = ""] = kaiak
    session.inventory.store.unitByCode(code).status = "sold"
    await answer(app, YES_AND_FINISH)

    const problem = spacedPattern(
      `A unidade ${code} já foi vendida. Tire-a da venda e tente de novo. O cartão já foi cobrado (${shownBrl(6990)}): não cobre de novo.`
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(problem)
    )
    expect(screen.getByText("InfinitePay: aprovado")).toBeVisible()
    expect(charge).toMatchObject({ status: "approved", saleId: null })
    expect(savedDraft()?.idempotencyKey).not.toBe(draft.idempotencyKey)

    // The same item from the shelf: the card isn't charged again.
    saveDraft(session, [other], { payments: savedDraft()?.payments ?? [] })
    cleanup()
    const again = openCharging(session)
    await press(again, "Finalizar venda")
    await expectSold(session)
    expect(session.sales.charges.charges).toHaveLength(1)
    expect(charge.saleId).not.toBeNull()
  })

  it("comes back with the difference when the price changed meanwhile", async () => {
    const { session, app } = await atTheQuestion()
    session.inventory.withStorePrice("Natal", "v-kaiak-25", 7490)
    await answer(app, YES_AND_FINISH)

    await press(app, "Dar desconto de R$\u00a05,00")
    await press(app, "Finalizar venda")
    await expectSold(session)
  })

  it("locks to “Tentar de novo” when the sale got no answer, even after a reload: one sale", async () => {
    const { session, app } = await atTheQuestion()
    session.sales.failWith("createSale", "lost-response")
    await answer(app, YES_AND_FINISH)
    expect(
      await screen.findByText(
        /O cartão já foi cobrado .*: não cobre de novo\.$/
      )
    ).toBeVisible()
    cleanup()

    const again = openCharging(session)
    expect(
      await screen.findByText(/^Não deu para confirmar se a venda foi/)
    ).toBeVisible()
    await press(again, "Tentar de novo")
    await expectSold(session)
    const [first, retry] = saleKeys(session.sales)
    expect(retry).toBe(first)
  })

  it("needs one tap more after a reload between the two requests", async () => {
    const { session, app, question } = await atTheQuestion()
    // Recorded, but the app was gone before the answer.
    session.sales.failWith("approveCardCharge", "lost-response")
    await app.user.click(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    )
    await waitFor(() => expect(approvals(session)).toBe(1))
    cleanup()

    const again = openCharging(session, { url: "/" })
    const approved = await screen.findByRole("dialog", {
      name: "Cobrança aprovada",
    })
    expect(saleKeys(session.sales)).toEqual([])
    await again.user.click(
      within(approved).getByRole("button", { name: "Finalizar venda" })
    )
    await expectSold(session)
  })

  it("still finishes when she left the screen before the approval came back", async () => {
    const { session, app, question } = await atTheQuestion()
    const release = session.sales.hold("approveCardCharge")
    await app.user.click(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    )
    await waitFor(() => expect(approvals(session)).toBe(1))
    await act(() => app.router.navigate("/vendas"))
    await screen.findByRole("heading", { level: 1, name: "Vendas" })
    release()

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(app.router.state.location.pathname).toBe("/vendas")
    expect(session.sales.sales.sales).toHaveLength(1)
    expect(savedDraft()?.lines).toEqual([])
  })

  it("opens the sale another tab finished meanwhile instead of making one", async () => {
    const { session, app, question, kaiak, charge } = await atTheQuestion()
    const release = session.sales.hold("approveCardCharge")
    await app.user.click(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    )
    await waitFor(() => expect(approvals(session)).toBe(1))
    charge.status = "approved"
    session.sales.withSale({
      id: "sale-other-tab",
      store: "Natal",
      codes: [kaiak[0] ?? ""],
      payments: [
        {
          method: "credit_card",
          amount_cents: 6990,
          charge_id: charge.id,
        },
      ],
    })
    charge.saleId = "sale-other-tab"
    saveDraft(session, [], { payments: [{ method: "pix", amount: "" }] })
    release()

    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe("/vendas/sale-other-tab")
    )
    expect(saleKeys(session.sales)).toEqual([])
  })

  it("makes no sale on a charge that already paid another, and says which", async () => {
    const { session, app, question, charge } = await atTheQuestion()
    // Answered and used in Safari, while this app held the draft.
    setPageVisibility("hidden")
    charge.status = "approved"
    charge.saleId = "sale-in-safari"
    await app.user.click(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    )

    const used = await screen.findByRole("dialog", {
      name: "Esta cobrança já pagou outra venda",
    })
    expect(
      within(used).getByRole("link", { name: "Ver a venda" })
    ).toHaveAttribute("href", "/vendas/sale-in-safari")
    expect(saleKeys(session.sales)).toEqual([])
  })
})

describe("a split payment", () => {
  const TWO_CARDS = {
    payments: [
      { method: "credit_card" as const, amount: "60,00" },
      { method: "debit_card" as const, amount: "9,90" },
    ],
  }

  it("charges each card in turn: only the last “Sim” finishes the sale", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], TWO_CARDS)
    const app = openCharging(session)
    const first = await chargeAndComeBack(app)
    expect(first.textContent.replace(/\s/g, " ")).toContain(
      `A venda continua aberta. Falta cobrar ${shownBrl(990)} no cartão de débito.`
    )
    await answer(app, YES_AND_BACK)

    // Back on the sale, on the card that is missing.
    await findToast(
      `Cartão aprovado: ${shownBrl(6000)}. Falta cobrar ${shownBrl(990)} no cartão de débito.`
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        spacedPattern(`Falta cobrar ${shownBrl(990)} no cartão de débito.`)
      )
    )
    expect(saleKeys(session.sales)).toEqual([])
    expect(
      screen.getByRole("button", { name: spaced(`Cobrar ${shownBrl(990)}`) })
    ).toBeEnabled()

    await chargeAndComeBack(app)
    await answer(app, YES_AND_FINISH)
    await expectSold(session)
    const [credit, debit] = session.sales.charges.charges
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6000, charge_id: credit?.id },
        { method: "debit_card", amount_cents: 990, charge_id: debit?.id },
      ],
    })
  })

  it("skips the card she says another machine charged", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], TWO_CARDS)
    const app = openCharging(session)
    const [first] = await screen.findAllByRole("button", {
      name: "Já cobrei em outra maquininha",
    })
    if (!first) throw new Error("no card row offers it")
    await app.user.click(first)
    expect(
      screen.getByRole("button", { name: spaced(`Cobrar ${shownBrl(990)}`) })
    ).toBeVisible()

    await chargeAndComeBack(app)
    await answer(app, YES_AND_FINISH)

    await expectSold(session)
    const [body] = session.sales.requestsTo("createSale").map((r) => r.body)
    expect(body).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6000, card_installments: 1 },
        {
          method: "debit_card",
          amount_cents: 990,
          charge_id: session.sales.charges.latest().id,
        },
      ],
    })
    expect(JSON.stringify(body)).not.toContain("otherMachine")
  })

  it("reminds her of the Pix the same tap records as received", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      payments: [
        { method: "credit_card", amount: "60,00" },
        { method: "pix", amount: "9,90" },
      ],
    })
    const question = await chargeAndComeBack(openCharging(session))

    expect(question.textContent.replace(/\s/g, " ")).toContain(
      `A venda também recebe ${shownBrl(990)} no Pix: confira antes.`
    )
    expect(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    ).toBeEnabled()
  })
})

describe("a declined card", () => {
  it("is charged again in one tap, and the second answer finishes the sale", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app, { installments: 3 })
    await answer(app, "Não aprovou")
    await press(app, "Cobrar de novo: R$\u00a069,90 em 3x")
    const link = await screen.findByRole("link", { name: "Abrir InfinitePay" })
    expect(link.getAttribute("href")).toContain("installments=3&")
    await tapLink(app, link)
    expect(await findQuestion()).toBeVisible()
    await answer(app, YES_AND_FINISH)

    await expectSold(session)
    const [declined, approved] = session.sales.charges.charges
    expect(declined).toMatchObject({ status: "declined", saleId: null })
    expect(approved?.saleId).toBe(session.sales.sales.sales[0]?.id)
  })
})

it("asks again on the question while the first charge waits, never offering another", async () => {
  const { app } = await atTheQuestion()
  await app.user.click(screen.getByRole("button", { name: "Fechar" }))
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: QUESTION })).toBeNull()
  )
  expect(screen.queryByRole("button", { name: CHARGE })).toBeNull()
  await press(app, "Responder cobrança")
  expect(await findQuestion()).toBeVisible()
})
