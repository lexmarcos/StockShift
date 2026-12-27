import { screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import type { SaleDraft } from "@/features/sales/utils/sale-draft"
import { UNCHOSEN_ROW } from "@/features/sales/utils/sale-money"
import { shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  saveDraft,
  savedDraft,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  saleSummary,
} from "@/testing/sales-fixtures"

// 2026-12-27: a sale was finished as Pix, which came chosen, with neither
// the total nor the method on screen. A seller can't cancel a sale.

beforeAll(preloadSalesRoutes)
afterEach(() => vi.restoreAllMocks())

const DEVICES: Device[] = ["phone", "desktop"]
const METHODS = [
  "Dinheiro",
  "Pix",
  "Cartão de débito",
  "Cartão de crédito",
  "Fiado",
]

/** One Kaiak (R$ 69,90) read, nothing said about the payment. */
function openRead(device: Device, change: Partial<SaleDraft> = {}) {
  const { session, kaiak } = chargingSession({ seller: true })
  saveDraft(session, [kaiak[0]], { payments: [UNCHOSEN_ROW], ...change })
  return { session, app: openSales("/vendas/nova", device, session) }
}

const finishButton = () =>
  screen.findByRole("button", { name: "Finalizar venda" })

describe.each(DEVICES)("how a new sale is paid (%s)", (device) => {
  it("is asked: nothing comes chosen, and finishing goes to the choice", async () => {
    const { app, session } = openRead(device)
    const finish = await finishButton()
    const group = screen.getByRole("radiogroup", { name: "Forma de pagamento" })
    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => radio.textContent)
    ).toEqual(METHODS)
    expect(within(group).queryByRole("radio", { checked: true })).toBeNull()

    await app.user.click(finish)

    await waitFor(() => expect(group).toHaveFocus())
    expect(group).toHaveAccessibleDescription("Escolha a forma de pagamento.")
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)

    await choosePayment(app.user, "Dinheiro")

    expect(screen.getByRole("radio", { name: "Dinheiro" })).toBeChecked()
    expect(screen.queryByText("Escolha a forma de pagamento.")).toBeNull()
    await app.user.click(finish)
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [{ method: "cash", amount_cents: 6990 }],
    })
  })

  it("is said beside the main button with the total, discount included", async () => {
    const { app } = openRead(device)
    const finish = await finishButton()
    expect(saleSummary()).toHaveTextContent(
      /^Total: R\$\s69,90, Escolha o pagamento. Ver pagamento$/
    )

    await choosePayment(app.user, "Cartão de crédito")
    await app.user.type(
      screen.getByRole("textbox", { name: "Desconto em reais" }),
      "9,90"
    )

    // What a screen reader hears on the button that finishes the sale.
    expect(finish).toHaveAccessibleDescription(
      /^Total:\s?R\$\s60,00,\s?Cartão de crédito em 1x$/
    )
    // Never by itself: it changes with each label read.
    expect(saleSummary().closest("[aria-live], [role=status]")).toBeNull()
  })

  it("is one tap away from there", async () => {
    const scrolled = vi.fn<(options?: ScrollIntoViewOptions) => void>()
    Element.prototype.scrollIntoView = scrolled
    const { app } = openRead(device)
    await finishButton()

    await app.user.click(saleSummary())
    expect(
      screen.getByRole("radiogroup", { name: "Forma de pagamento" })
    ).toHaveFocus()

    await choosePayment(app.user, "Pix")
    await app.user.click(saleSummary())
    expect(screen.getByRole("region", { name: "Pagamento" })).toHaveFocus()
    expect(scrolled).toHaveBeenCalledWith({ block: "start" })
  })

  it("is asked for each part of a split payment", async () => {
    const { app, session } = openRead(device)
    const finish = await finishButton()
    await choosePayment(app.user, "Pix")
    await app.user.click(
      screen.getByRole("button", { name: "Dividir pagamento" })
    )
    const [first, second] = [1, 2].map((n) =>
      screen.getByRole("group", { name: `Pagamento ${n}` })
    )
    if (!first || !second) throw new Error("expected two payment rows")
    await app.user.type(within(first).getByLabelText("Valor"), "30")
    await app.user.click(
      screen.getByRole("button", { name: "Completar o que falta" })
    )

    await app.user.click(finish)

    await waitFor(() =>
      expect(within(second).getByRole("radiogroup")).toHaveFocus()
    )
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)
    await choosePayment(app.user, "Dinheiro", second)
    expect(saleSummary()).toHaveTextContent(/Pix e dinheiro/)
    await app.user.click(finish)
    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [
        { method: "pix", amount_cents: 3000 },
        { method: "cash", amount_cents: 3990 },
      ],
    })
  })

  it("is not asked when the discount covers the sale", async () => {
    const { app, session } = openRead(device, {
      discount: { kind: "percent", text: "100" },
    })
    const finish = await finishButton()
    expect(screen.queryByRole("radio")).toBeNull()
    expect(saleSummary()).toHaveTextContent(/Nada a receber/)

    await app.user.click(finish)

    await findToast(`Venda finalizada: ${shownBrl(0)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [],
    })
  })

  it("stays in sight, and as it was sent, while the sale waits for an answer", async () => {
    const { app, session } = openRead(device)
    const finish = await finishButton()
    await choosePayment(app.user, "Pix")
    session.sales.failWith("createSale", "network")
    await app.user.click(finish)
    await screen.findByRole("button", { name: "Tentar de novo" })

    expect(screen.getByRole("radio", { name: "Pix" })).toBeChecked()
    for (const radio of screen.getAllByRole("radio"))
      expect(radio).toBeDisabled()
    expect(saleSummary()).toHaveTextContent(/R\$\s69,90, Pix/)
    expect(savedDraft()?.payments).toEqual([{ method: "pix", amount: "" }])
  })
})
