import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import {
  answer,
  CHARGE,
  chargeAndComeBack,
  chargeKeys,
  chargingSession,
  findQuestion,
  ON_PHONE,
  openCharging,
  prepareCharge,
  QUESTION,
  saveDraft,
  savedDraft,
  setPageVisibility,
  tapLink,
  YES_AND_FINISH,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import {
  preloadSalesRoutes,
  spaced,
  spacedPattern,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)
afterEach(() => {
  setPageVisibility("visible")
  vi.restoreAllMocks()
})

const HOW_MANY = "Em quantas vezes?"
const OTHER_MACHINE = "Já cobrei em outra maquininha"

/** The one charge the draft on this device holds. */
function draftCharge() {
  const row = savedDraft()?.payments[0]
  return row && row.method !== "fiado" ? (row.charge ?? null) : null
}

/** The charge's header for the R$ 69,90 of these sales. */
function chargeHeader(installments: number): RegExp {
  return spacedPattern(
    `${shownBrl(6990)} · Cartão de crédito em ${installments}x`
  )
}

/** The line naming the store of the sale ("Loja: Natal"). */
function saleStore() {
  return screen.getByText("Loja:", { selector: "span" }).parentElement
}

describe("the main button with a card chosen", () => {
  it("charges the row's amount on a phone, and finishes the sale on a computer", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    openCharging(session)
    expect(
      await screen.findByRole("button", {
        name: spaced(`Cobrar ${shownBrl(6990)}`),
      })
    ).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Finalizar venda" })).toBeNull()
    cleanup()

    openCharging(session, {
      device: "desktop",
      charging: { ...ON_PHONE, onPhone: false },
    })
    await screen.findByRole("button", { name: "Finalizar venda" })
    expect(screen.queryByRole("button", { name: CHARGE })).toBeNull()
    expect(screen.queryByRole("button", { name: OTHER_MACHINE })).toBeNull()
  })

  it("finishes a sale on Pix, or on a card once she says another machine charged it", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      payments: [{ method: "pix", amount: "" }],
    })
    const app = openCharging(session)
    await screen.findByRole("button", { name: "Finalizar venda" })
    expect(screen.queryByRole("button", { name: CHARGE })).toBeNull()
    await app.user.selectOptions(
      screen.getByRole("combobox", { name: "Pagamento" }),
      "credit_card"
    )
    expect(screen.queryByRole("button", { name: "Finalizar venda" })).toBeNull()

    const other = screen.getByRole("button", { name: OTHER_MACHINE })
    expect(other).toHaveAttribute("aria-pressed", "false")
    await app.user.click(other)
    expect(other).toHaveAttribute("aria-pressed", "true")
    expect(savedDraft()?.payments).toMatchObject([{ otherMachine: true }])
    // A wrong tap is taken back by another.
    await app.user.click(other)
    expect(screen.getByRole("button", { name: CHARGE })).toBeVisible()
    await app.user.click(other)
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [{ method: "credit_card", amount_cents: 6990 }],
    })
    expect(session.sales.requestsTo("createCardCharge")).toHaveLength(0)
  })

  it("says why it can't charge yet: the minimum, or payments that don't close the total", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      discount: { kind: "cents", text: "69,00" },
    })
    const small = openCharging(session)
    await small.user.click(await screen.findByRole("button", { name: CHARGE }))
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        spacedPattern("O InfinitePay só cobra a partir de R$ 1,00.")
      )
    )
    cleanup()

    saveDraft(session, [kaiak[0]], {
      discount: { kind: "cents", text: "67,40" },
      payments: [{ method: "credit_card", amount: "", cardInstallments: 3 }],
    })
    const thin = openCharging(session)
    await thin.user.click(await screen.findByRole("button", { name: CHARGE }))
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        spacedPattern(
          "Cada parcela no InfinitePay tem de ser de R$ 1,00 ou mais. Escolha menos vezes."
        )
      )
    )
    cleanup()

    saveDraft(session, [kaiak[0]], {
      payments: [
        { method: "credit_card", amount: "50" },
        { method: "pix", amount: "9,90" },
      ],
    })
    const short = openCharging(session)
    await short.user.click(await screen.findByRole("button", { name: CHARGE }))
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        spacedPattern(`Falta ${shownBrl(1000)} para completar o total.`)
      )
    )
    expect(session.sales.requestsTo("createCardCharge")).toHaveLength(0)
  })
})

describe("charging in InfinitePay's app", () => {
  it("takes the sale's installments, registers the charge, then shows a ready link with the proven parameters", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)

    const picker = await screen.findByRole("combobox", { name: HOW_MANY })
    const options = within(picker)
      .getAllByRole("option")
      .map((option) => option.textContent.replace(/\s/g, " "))
    expect(options).toContain(`3x de ${shownBrl(2330)}`)
    expect(options.at(-1)).toBe(`12x de ${shownBrl(582)}`)
    expect(session.sales.requestsTo("createCardCharge")).toHaveLength(0)
    await app.user.selectOptions(picker, "3")
    await app.user.click(screen.getByRole("button", { name: CHARGE }))

    // One tap: the number isn't asked again, only shown.
    const link = await screen.findByRole("link", { name: "Abrir InfinitePay" })
    const ready = screen.getByRole("dialog", { name: "Cobrança pronta" })
    expect(within(ready).queryByRole("combobox")).toBeNull()
    expect(ready).toHaveAccessibleDescription(chargeHeader(3))
    expect(ready.textContent.replace(/\s/g, " ")).toContain(
      `${shownBrl(6990)} no crédito, em 3x de ${shownBrl(2330)}`
    )
    const { orderRef } = session.sales.charges.latest()
    expect(link).toHaveAttribute(
      "href",
      `infinitepaydash://infinitetap-app?amount=6990&payment_method=credit&installments=3&order_id=${orderRef}&result_url=https%3A%2F%2Floja.test%2Fretorno-infinitepay&app_client_referrer=StockShift&af_force_deeplink=true`
    )
    expect(session.sales.requestsTo("createCardCharge")[0]?.body).toEqual({
      store_id: "store-natal",
      idempotency_key: chargeKeys(session)[0],
      method: "credit_card",
      amount_cents: 6990,
      installments: 3,
    })
    expect(draftCharge()).toMatchObject({
      id: session.sales.charges.latest().id,
      orderRef,
      installments: 3,
      opened: false,
      status: "open",
    })
  })

  it("goes straight to the link on debit", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      payments: [{ method: "debit_card", amount: "" }],
    })
    const app = openCharging(session)

    const link = await prepareCharge(app)

    expect(link.getAttribute("href")).toContain(
      "payment_method=debit&installments=1&"
    )
    expect(screen.getByRole("dialog").textContent).toMatch(/no débito/)
    expect(screen.queryByRole("combobox", { name: HOW_MANY })).toBeNull()
  })

  it("has the charge's key on the device before the request goes out", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const release = session.sales.hold("createCardCharge")
    const app = openCharging(session)
    const offer = await screen.findByRole("button", { name: CHARGE })
    const savedAtRequest: (string | undefined)[] = []
    const original = window.fetch.bind(window)
    vi.spyOn(window, "fetch").mockImplementation((...args) => {
      if (args[1]?.method === "POST") savedAtRequest.push(draftCharge()?.key)
      return original(...args)
    })
    await app.user.click(offer)

    await screen.findByText("Preparando a cobrança…")
    await waitFor(() => expect(chargeKeys(session)).toHaveLength(1))
    expect(savedAtRequest).toEqual(chargeKeys(session))
    expect(draftCharge()).toMatchObject({
      key: chargeKeys(session)[0],
      id: null,
      orderRef: null,
    })
    expect(screen.queryByRole("link", { name: "Abrir InfinitePay" })).toBeNull()
    release()
    expect(
      await screen.findByRole("link", { name: "Abrir InfinitePay" })
    ).toBeVisible()
  })

  it("replays a lost answer with the same key, even after a reload: one charge", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    session.sales.failWith("createCardCharge", "lost-response")
    const app = openCharging(session)
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: HOW_MANY }),
      "2"
    )
    await app.user.click(screen.getByRole("button", { name: CHARGE }))
    expect(
      await screen.findByText(/Nada foi cobrado do cartão ainda\.$/)
    ).toBeVisible()
    cleanup()

    const again = openCharging(session)
    await again.user.click(
      await screen.findByRole("button", { name: "Tentar de novo" })
    )

    expect(
      await screen.findByRole("link", { name: "Abrir InfinitePay" })
    ).toBeVisible()
    const [lost, replayed] = chargeKeys(session)
    expect(replayed).toBe(lost)
    expect(session.sales.charges.charges).toHaveLength(1)
    expect(session.sales.requestsTo("createCardCharge")[1]?.body).toEqual(
      session.sales.requestsTo("createCardCharge")[0]?.body
    )
  })

  it("says a refusal in words and charges with a new key next time", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    session.sales.failWith("createCardCharge", {
      status: 422,
      detail:
        "amount_cents must be >= 7000 (at least 100 per installment, 70 asked), got 6990",
    })
    const app = openCharging(session)
    await app.user.click(await screen.findByRole("button", { name: CHARGE }))
    expect(
      await screen.findByText(/Cada parcela tem de ser de R\$ 1,00 ou mais/)
    ).toBeVisible()
    expect(draftCharge()).toBeNull()
    session.sales.recover("createCardCharge")

    await app.user.click(screen.getByRole("button", { name: "Tentar de novo" }))

    await screen.findByRole("link", { name: "Abrir InfinitePay" })
    const [refused, made] = chargeKeys(session)
    expect(made).not.toBe(refused)
  })

  it("cancels a charge never opened without a question, and keeps the installments", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await prepareCharge(app, { installments: 3 })

    await app.user.click(
      screen.getByRole("button", { name: "Cancelar cobrança" })
    )

    expect(await screen.findByRole("button", { name: CHARGE })).toBeEnabled()
    expect(screen.getByRole("combobox", { name: HOW_MANY })).toHaveValue("3")
    expect(session.sales.charges.latest().status).toBe("declined")
    expect(draftCharge()).toBeNull()
  })
})

describe("coming back from InfinitePay's app", () => {
  it("asks whether it approved and why, and the answer finishes the sale with the charge", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)

    const question = await chargeAndComeBack(app, {
      installments: 3,
      aut: "QDSLRR",
    })
    expect(await within(question).findByText("QDSLRR")).toBeVisible()
    expect(question).toHaveTextContent(
      "O InfinitePay não avisa o StockShift se o cartão passou: responda pelo que apareceu na tela dele."
    )
    expect(question).toHaveTextContent(
      "“Sim” finaliza a venda: se for engano, só cancelando a venda."
    )
    // Not even the code reads as an approval.
    expect(question).not.toHaveTextContent(/autoriza/)
    await answer(app, YES_AND_FINISH)

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    const charge = session.sales.charges.latest()
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6990, charge_id: charge.id },
      ],
    })
    expect(
      await screen.findByText("InfinitePay · autorização QDSLRR")
    ).toBeVisible()
  })

  it("never takes the codes for an approval: the question stays, nothing is sent", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)

    const question = await chargeAndComeBack(app, { aut: "QDSLRR" })
    await within(question).findByText("QDSLRR")
    // Longer than the polling goes on.
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(await findQuestion()).toBeVisible()
    expect(session.sales.requestsTo("approveCardCharge")).toHaveLength(0)
    expect(session.sales.charges.latest().status).toBe("open")
    expect(draftCharge()?.status).toBe("open")
    for (const name of [YES_AND_FINISH, "Não aprovou"])
      expect(within(question).getByRole("button", { name })).not.toHaveFocus()
  })

  it("can be answered with no codes at all, and stops looking for them", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    const question = await chargeAndComeBack(app)
    const reads = () => session.sales.requestsTo("cardCharge").length

    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(2))
    await new Promise((resolve) => setTimeout(resolve, 600))
    const stopped = reads()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(reads()).toBe(stopped)

    expect(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    ).toBeEnabled()
    // Back on screen again: it looks again.
    setPageVisibility("hidden")
    setPageVisibility("visible")
    await waitFor(() => expect(reads()).toBeGreaterThan(stopped))
  })

  it("lands on the question when the app reopens, with the sale locked in words", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    await chargeAndComeBack(openCharging(session))
    cleanup()

    const app = openCharging(session, { url: "/" })

    const question = await findQuestion()
    expect(app.router.state.location.pathname).toBe("/vendas/nova")
    await app.user.click(
      within(question).getByRole("button", { name: "Fechar" })
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(
      screen.getByText(
        "Diga se a cobrança no InfinitePay aprovou. Até lá, os itens e o pagamento ficam como estão."
      )
    ).toBeVisible()
    for (const name of [
      "Ler etiquetas",
      "Finalizar venda",
      "Escolher cliente",
      "Dividir pagamento",
      "Descartar venda",
      `Tirar ${kaiak[0] ?? ""} da venda`,
    ])
      expect(screen.queryByRole("button", { name })).toBeNull()
    expect(
      screen.getByRole("textbox", { name: "Desconto em reais" })
    ).toBeDisabled()

    await app.user.click(
      screen.getByRole("button", { name: "Responder cobrança" })
    )
    expect(await findQuestion()).toBeVisible()
  })

  it("asks before opening the same charge again", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    const question = await chargeAndComeBack(app)
    expect(
      within(question).queryByRole("link", { name: "Abrir InfinitePay" })
    ).toBeNull()

    await app.user.click(
      within(question).getByRole("button", { name: "Abrir de novo" })
    )

    expect(
      await screen.findByText(
        "Se o cliente já aproximou o cartão, confira no InfinitePay antes de cobrar de novo."
      )
    ).toBeVisible()
    const link = screen.getByRole("link", { name: "Abrir InfinitePay" })
    expect(link.getAttribute("href")).toContain(
      session.sales.charges.latest().orderRef
    )
    expect(session.sales.charges.charges).toHaveLength(1)
    await app.user.click(screen.getByRole("button", { name: "Voltar" }))
    expect(await findQuestion()).toBeVisible()
  })

  it("opens InfinitePay once on a double tap", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    const link = await prepareCharge(app)

    expect(await tapLink(app, link)).toBe(true)
    expect(draftCharge()?.opened).toBe(true)
    expect(await tapLink(app, link)).toBe(false)
    expect(await findQuestion()).toBeVisible()
  })

  it("after a decline, charges again with a new key and a new charge", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app)
    await answer(app, "Não aprovou")
    const dead = await screen.findByRole("dialog", {
      name: "O cartão não aprovou",
    })

    await app.user.click(
      within(dead).getByRole("button", { name: /^Cobrar de novo/ })
    )

    await screen.findByRole("link", { name: "Abrir InfinitePay" })
    const [first, second] = chargeKeys(session)
    expect(second).not.toBe(first)
    expect(session.sales.charges.charges.map((c) => c.status)).toEqual([
      "declined",
      "open",
    ])
  })

  it("after a decline, keeps the installments, and the button says what will be charged", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app, { installments: 3 })
    await answer(app, "Não aprovou")
    const dead = await screen.findByRole("dialog", {
      name: "O cartão não aprovou",
    })
    const chargeAgain = (count: number) =>
      within(dead).getByRole("button", {
        name: spaced(`Cobrar de novo: ${shownBrl(6990)} em ${count}x`),
      })
    const installments = within(dead).getByRole("combobox", { name: HOW_MANY })
    expect(installments).toHaveValue("3")
    expect(chargeAgain(3)).toBeEnabled()
    await app.user.selectOptions(installments, "2")
    // What was refused stays as it was.
    expect(dead).toHaveAccessibleDescription(chargeHeader(3))
    await app.user.click(chargeAgain(2))

    await screen.findByRole("link", { name: "Abrir InfinitePay" })
    expect(session.sales.charges.charges.map((c) => c.installments)).toEqual([
      3, 2,
    ])
  })

  it("keeps no more installments than a smaller amount allows", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      // R$ 2,50 left to pay: two installments of at least R$ 1,00.
      discount: { kind: "cents", text: "67,40" },
      payments: [
        {
          method: "credit_card",
          amount: "",
          charge: {
            key: "charge-key",
            amountCents: 6990,
            installments: 10,
            id: "charge-1",
            orderRef: "ref-1",
            opened: true,
            status: "declined",
            saleId: null,
          },
        },
      ],
    })
    const app = openCharging(session)
    await app.user.click(
      await screen.findByRole("button", { name: "Resolver cobrança" })
    )

    expect(await screen.findByRole("combobox", { name: HOW_MANY })).toHaveValue(
      "2"
    )
    expect(
      screen.getByRole("button", {
        name: spaced(`Cobrar de novo: ${shownBrl(250)} em 2x`),
      })
    ).toBeEnabled()
  })

  it("never sells on a declined charge as if another machine took the card", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app)
    await answer(app, "Não aprovou")
    const dead = await screen.findByRole("dialog", {
      name: "O cartão não aprovou",
    })
    await app.user.click(within(dead).getByRole("button", { name: "Fechar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )

    expect(
      await screen.findByText(
        /Há uma cobrança do InfinitePay que não vale para esta venda/
      )
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)

    await app.user.click(
      screen.getByRole("button", { name: "Resolver cobrança" })
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Mudar a forma de pagamento" })
    )
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: "Pagamento" }),
      "cash"
    )
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [{ method: "cash", amount_cents: 6990 }],
    })
  })

  it("doesn't call a split payment closed with a declined card in it", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      payments: [
        { method: "credit_card", amount: "60,00" },
        { method: "pix", amount: "9,90" },
      ],
    })
    const app = openCharging(session)
    await chargeAndComeBack(app)
    await answer(app, "Não aprovou")
    await app.user.click(await screen.findByRole("button", { name: "Fechar" }))

    expect(
      await screen.findByText("Falta resolver a cobrança que não valeu")
    ).toBeVisible()
    expect(screen.queryByText("Valores fecham o total")).toBeNull()
  })

  it("undoes a wrong “Não aprovou”, then finishes in one more tap", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app)
    await answer(app, "Não aprovou")

    await app.user.click(
      await screen.findByRole("button", { name: "Toquei errado: aprovou" })
    )

    const approved = await screen.findByRole("dialog", {
      name: "Cobrança aprovada",
    })
    expect(session.sales.charges.latest().status).toBe("approved")
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)
    await app.user.click(
      within(approved).getByRole("button", { name: "Finalizar venda" })
    )
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
  })

  it("keeps the question when the answer gets lost, and takes it again", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    session.sales.failWith("approveCardCharge", "lost-response")
    const app = openCharging(session)
    const question = await chargeAndComeBack(app)

    await app.user.click(
      within(question).getByRole("button", { name: YES_AND_FINISH })
    )
    expect(
      await screen.findByText(/Sua resposta ainda não foi guardada\.$/)
    ).toBeVisible()
    expect(draftCharge()?.status).toBe("open")
    await answer(app, YES_AND_FINISH)

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.sales.sales).toHaveLength(1)
  })

  it("takes an answer given somewhere else (the API's status, not the codes)", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app)
    setPageVisibility("hidden")
    session.sales.charges.latest().status = "approved"
    setPageVisibility("visible")

    const approved = await screen.findByRole("dialog", {
      name: "Cobrança aprovada",
    })
    expect(draftCharge()?.status).toBe("approved")
    expect(screen.queryByRole("dialog", { name: QUESTION })).toBeNull()
    // Someone else said it: finishing is still hers to ask.
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)
    await app.user.click(
      within(approved).getByRole("button", { name: "Finalizar venda" })
    )
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
  })

  it("keeps an empty sale in the store she switched to", async () => {
    const { session } = chargingSession()
    // What finishing a sale in Natal leaves behind.
    saveDraft(session, [], { payments: [{ method: "pix", amount: "" }] })
    const app = openCharging(session)
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: "Loja atual" }),
      "store-janduis"
    )
    await waitFor(() => expect(saleStore()).toHaveTextContent("Loja: Janduís"))

    setPageVisibility("hidden")
    setPageVisibility("visible")

    expect(saleStore()).toHaveTextContent("Loja: Janduís")
  })

  it("goes on from what another tab of this browser saved", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await chargeAndComeBack(app)
    setPageVisibility("hidden")
    // Android may come back in a new tab, where she finished the sale.
    saveDraft(session, [], { payments: [{ method: "pix", amount: "" }] })
    setPageVisibility("visible")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(
      await screen.findByText(/^Leia a etiqueta de cada item\./)
    ).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/vendas/nova")
  })
})
