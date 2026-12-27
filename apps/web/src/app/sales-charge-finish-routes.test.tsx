import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { startCharge } from "@/features/sales/utils/charge-rows"
import { isChosen, type PaymentRow } from "@/features/sales/utils/sale-money"
import { shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  openCharging,
  QUESTION,
  saveDraft,
  savedDraft,
  setPageVisibility,
} from "@/testing/charge-fixtures"
import type { StoredCharge } from "@/testing/fake-sales-charges"
import { findToast } from "@/testing/find-toast"
import {
  choosePayment,
  preloadSalesRoutes,
  saleKeys,
  spaced,
  type SalesSession,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)
afterEach(() => setPageVisibility("visible"))

/** The row of a charge she already approved, as the draft keeps it. */
function approvedRow(charge: StoredCharge): PaymentRow {
  const [row] = startCharge([{ method: charge.method, amount: "" }], 0, {
    key: charge.key,
    amountCents: charge.amountCents,
    installments: charge.installments,
  })
  if (!row || !isChosen(row) || row.method === "fiado" || !row.charge)
    throw new Error("startCharge made no charge row")
  return {
    ...row,
    charge: {
      ...row.charge,
      id: charge.id,
      orderRef: charge.orderRef,
      opened: true,
      status: "approved",
    },
  }
}

/** A sale of one Kaiak (R$ 69,90) the card already paid. */
function paidDraft(
  extra: { codes?: (string | undefined)[]; rows?: PaymentRow[] } = {}
) {
  const made = chargingSession()
  const { session, kaiak } = made
  session.sales.withCharge({ store: "Natal", amountCents: 6990 })
  const charge = session.sales.charges.latest()
  saveDraft(session, extra.codes ?? [kaiak[0]], {
    payments: [approvedRow(charge), ...(extra.rows ?? [])],
  })
  return { ...made, charge }
}

const bodyOf = (session: SalesSession) =>
  session.sales.requestsTo("createSale").at(-1)?.body

async function finish(app: ReturnType<typeof openCharging>) {
  await app.user.click(
    await screen.findByRole("button", { name: "Finalizar venda" })
  )
}

async function chooseOverlay(name: RegExp | string, button: string) {
  const dialog = await screen.findByRole("dialog", { name })
  return within(dialog).getByRole("button", { name: button })
}

/** Presses "Tirar da venda" on the charged row. */
async function askRelease(app: ReturnType<typeof openCharging>) {
  await app.user.click(
    await screen.findByRole("button", {
      name: spaced(`Tirar cobrança de ${shownBrl(6990)}`),
    })
  )
  return screen.findByRole("dialog", {
    name: spaced(`Tirar a cobrança de ${shownBrl(6990)}?`),
  })
}

describe("a sale the card already paid", () => {
  it("keeps the charged row as it is and the rest editable, and the rows must still close", async () => {
    const { session, kaiak, charge } = paidDraft()
    const app = openCharging(session)

    const paid = await screen.findByRole("group", { name: "Pagamento 1" })
    expect(paid).toHaveTextContent("InfinitePay: aprovado")
    expect(within(paid).queryByRole("textbox")).toBeNull()
    expect(within(paid).queryByRole("combobox")).toBeNull()
    expect(screen.getByText("Valores fecham o total")).toBeVisible()
    expect(
      screen.getByRole("button", { name: `Tirar ${kaiak[0] ?? ""} da venda` })
    ).toBeEnabled()
    await finish(app)

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(bodyOf(session)).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6990, charge_id: charge.id },
      ],
    })
    expect(charge.saleId).not.toBeNull()
    expect(savedDraft()?.payments).toEqual([{ method: null, amount: "" }])
  })

  it("offers the difference as a discount when the price went up meanwhile", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    await screen.findByText("Valores fecham o total")
    session.inventory.withStorePrice("Natal", "v-kaiak-25", 7490)
    await finish(app)

    expect(
      await screen.findByText(
        `O total da venda é ${shownBrl(7490)}, mas o pagamento soma ${shownBrl(6990)}. Dê desconto da diferença ou receba o resto de outra forma.`
      )
    ).toBeVisible()
    await app.user.click(
      screen.getByRole("button", {
        name: spaced(`Dar desconto de ${shownBrl(500)}`),
      })
    )
    expect(await screen.findByText("Valores fecham o total")).toBeVisible()
    await finish(app)

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(bodyOf(session)).toMatchObject({
      discount: { cents: 500 },
      payments: [{ amount_cents: 6990, charge_id: charge.id }],
    })
  })

  it("or takes the rest in another method", async () => {
    const { session, kaiak, soap, charge } = paidDraft()
    saveDraft(session, [kaiak[0], soap[0]], {
      payments: [approvedRow(charge)],
    })
    const app = openCharging(session)
    // Beside the main button too.
    expect(await screen.findAllByText(`Falta ${shownBrl(990)}`)).toHaveLength(2)

    await app.user.click(screen.getByRole("button", { name: "Outra forma" }))
    await choosePayment(
      app.user,
      "Dinheiro",
      screen.getByRole("group", { name: "Pagamento 2" })
    )
    await app.user.click(
      screen.getByRole("button", { name: "Completar com Dinheiro" })
    )
    await finish(app)

    await findToast(`Venda finalizada: ${shownBrl(7980)}`)
    expect(bodyOf(session)).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6990, charge_id: charge.id },
        { method: "cash", amount_cents: 990 },
      ],
    })
  })

  it("gives the money back and charges again when the total went down", async () => {
    const { session, soap, charge } = paidDraft()
    saveDraft(session, [soap[0]], { payments: [approvedRow(charge)] })
    const app = openCharging(session)

    expect(
      await screen.findByText(
        `O total da venda é ${shownBrl(990)}, mas o cartão já pagou ${shownBrl(6990)}: ${shownBrl(6000)} a mais. Falta ler algum item? Se não, devolva o dinheiro no InfinitePay e cobre de novo o valor certo.`
      )
    ).toBeVisible()
    await finish(app)
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)
    await app.user.click(
      screen.getByRole("button", { name: "Devolver e cobrar de novo" })
    )
    await app.user.click(
      await chooseOverlay(
        new RegExp(String.raw`^Devolver R\$\s69,90\?$`),
        "Já devolvi o dinheiro"
      )
    )

    expect(
      await screen.findByText("InfinitePay: dinheiro já devolvido")
    ).toBeVisible()
    expect(charge.status).toBe("refunded")
    await app.user.click(
      await screen.findByRole("button", { name: "Resolver cobrança" })
    )
    await app.user.click(
      await screen.findByRole("button", { name: /^Cobrar de novo/ })
    )
    await screen.findByRole("link", { name: "Abrir InfinitePay" })
    expect(session.sales.charges.latest()).toMatchObject({
      amountCents: 990,
      status: "open",
    })
  })

  it("never drops the charge from a sale whose discount covers everything", async () => {
    const { session, kaiak, charge } = paidDraft()
    saveDraft(session, [kaiak[0]], {
      payments: [approvedRow(charge)],
      discount: { kind: "percent", text: "100" },
    })
    const app = openCharging(session)
    await screen.findByText("InfinitePay: aprovado")

    await finish(app)

    expect(
      await screen.findByText(
        new RegExp(
          String.raw`^O total da venda é R\$ 0,00, mas o cartão já pagou`
        )
      )
    ).toBeVisible()
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)
  })

  it("keeps the sale's own lost-answer retry: same key, same charge, one sale", async () => {
    const { session, charge } = paidDraft()
    session.sales.failWith("createSale", "lost-response")
    const app = openCharging(session)
    await finish(app)
    await app.user.click(
      await screen.findByRole("button", { name: "Tentar de novo" })
    )

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    const [lost, retried] = saleKeys(session.sales)
    expect(retried).toBe(lost)
    expect(session.sales.sales.sales).toHaveLength(1)
    expect(charge.saleId).toBe(session.sales.sales.sales[0]?.id)
  })
})

describe("the API refuses the charge", () => {
  it("links the sale it already paid, and the row stops paying", async () => {
    const { session, kaiak, charge } = paidDraft()
    session.sales.withSale({
      id: "sale-other",
      store: "Natal",
      codes: [kaiak[1] ?? ""],
    })
    const app = openCharging(session)
    await screen.findByText("InfinitePay: aprovado")
    charge.saleId = "sale-other"
    await finish(app)

    expect(
      await screen.findByText(
        "Esta cobrança do InfinitePay já pagou outra venda."
      )
    ).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Ver a venda que ela pagou" })
    ).toHaveAttribute("href", "/vendas/sale-other")
    expect(
      await screen.findByText("InfinitePay: já pagou outra venda")
    ).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Resolver cobrança" })
    )
    expect(
      await screen.findByRole("dialog", {
        name: "Esta cobrança já pagou outra venda",
      })
    ).toBeVisible()
  })

  it.each([
    [
      "declined" as const,
      "Esta cobrança do InfinitePay foi marcada como não aprovada. Cobre de novo ou mude a forma de pagamento.",
      "InfinitePay: não aprovou",
    ],
    [
      "refunded" as const,
      "O dinheiro desta cobrança do InfinitePay já foi devolvido. Cobre de novo ou mude a forma de pagamento.",
      "InfinitePay: dinheiro já devolvido",
    ],
  ])("says it was %s somewhere else", async (status, message, row) => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    await screen.findByText("InfinitePay: aprovado")
    charge.status = status
    await finish(app)

    expect(await screen.findByText(message)).toBeVisible()
    expect(await screen.findByText(row)).toBeVisible()
    await finish(app)
    expect(session.sales.requestsTo("createSale")).toHaveLength(1)
  })

  it("goes back to the question when the API has no answer yet", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    await screen.findByText("InfinitePay: aprovado")
    charge.status = "open"
    await finish(app)

    await app.user.click(
      await screen.findByRole("button", { name: "Responder cobrança" })
    )
    expect(await screen.findByRole("dialog", { name: QUESTION })).toBeVisible()
  })
})

describe("taking a charge off the sale", () => {
  it("says the money was charged and keeps it unless she chooses", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    const dialog = await askRelease(app)
    expect(dialog).toHaveTextContent("O cartão do cliente já foi cobrado")
    const keep = within(dialog).getByRole("button", {
      name: "Manter na venda",
    })
    await waitFor(() => expect(keep).toHaveFocus())

    await app.user.click(keep)

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByText("InfinitePay: aprovado")).toBeVisible()
    expect(charge.status).toBe("approved")
  })

  it("records the refund she made in InfinitePay's app", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    const dialog = await askRelease(app)

    await app.user.click(
      within(dialog).getByRole("button", { name: "Já devolvi o dinheiro" })
    )

    // Nothing says how she will be paid now: it is asked again.
    await screen.findByRole("radiogroup", { name: "Forma de pagamento" })
    expect(screen.queryByRole("radio", { checked: true })).toBeNull()
    expect(charge.status).toBe("refunded")
  })

  it("leaves it for another sale without touching it", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    const dialog = await askRelease(app)

    await app.user.click(
      within(dialog).getByRole("button", { name: "Deixar para outra venda" })
    )

    await screen.findByRole("radiogroup", { name: "Forma de pagamento" })
    expect(charge.status).toBe("approved")
    expect(session.sales.requestsTo("refundCardCharge")).toHaveLength(0)
  })

  it("undoes a wrong “Sim, aprovou”: the row stops paying", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    const dialog = await askRelease(app)

    await app.user.click(
      within(dialog).getByRole("button", { name: "Na verdade não aprovou" })
    )

    expect(await screen.findByText("InfinitePay: não aprovou")).toBeVisible()
    expect(charge.status).toBe("declined")
  })

  it("asks about the money before dropping the whole sale", async () => {
    const { session, charge } = paidDraft()
    const app = openCharging(session)
    await app.user.click(
      await screen.findByRole("button", { name: "Descartar venda" })
    )

    await app.user.click(
      await chooseOverlay("Descartar a venda?", "Deixar para outra venda")
    )

    expect(
      await screen.findByText(/^Leia a etiqueta de cada item\./)
    ).toBeVisible()
    expect(savedDraft()?.lines).toEqual([])
    expect(charge.status).toBe("approved")
  })

  it("drops a sale without charges after one confirmation", async () => {
    const { session, kaiak } = chargingSession()
    const before = saveDraft(session, [kaiak[0]])
    const app = openCharging(session)
    await app.user.click(
      await screen.findByRole("button", { name: "Descartar venda" })
    )

    await app.user.click(
      await chooseOverlay("Descartar a venda?", "Descartar venda")
    )

    await screen.findByText(/^Leia a etiqueta de cada item\./)
    expect(savedDraft()?.idempotencyKey).not.toBe(before.idempotencyKey)
  })
})
