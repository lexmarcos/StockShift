import { cleanup, screen, within } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption, shownBrl } from "@/testing/catalog-fixtures"
import {
  chargingSession,
  openCharging,
  ON_PHONE,
  saveDraft,
} from "@/testing/charge-fixtures"
import { findToast } from "@/testing/find-toast"
import { dayFromToday } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import { openSales, preloadSalesRoutes, spaced } from "@/testing/sales-fixtures"

// "Em quantas vezes?" on a credit card taken by another card machine, in a
// sale and in what a customer pays towards their fiado.

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]
const HOW_MANY = "Em quantas vezes?"

function finish(user: UserEvent) {
  return user.click(screen.getByRole("button", { name: "Finalizar venda" }))
}

// No InfinitePay here, whatever the screen's size: `openCharging` is the phone
// that has it.
describe.each(DEVICES)("credit on another card machine (%s)", (device) => {
  it("asks in how many times only for credit, 1x unless she says", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      payments: [{ method: "pix", amount: "" }],
    })
    const app = openSales("/vendas/nova", device, session)
    await screen.findByRole("button", { name: "Finalizar venda" })
    expect(screen.queryByLabelText(HOW_MANY)).toBeNull()
    await pickOption(app.user, device, "Pagamento", "Cartão de débito")
    expect(screen.queryByLabelText(HOW_MANY)).toBeNull()
    await pickOption(app.user, device, "Pagamento", "Cartão de crédito")
    expect(await screen.findByLabelText(HOW_MANY)).toBeVisible()

    await finish(app.user)

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6990, card_installments: 1 },
      ],
    })
  })

  it("keeps the number across a reload and shows it on the sale", async () => {
    const { session, kaiak } = chargingSession()
    saveDraft(session, [kaiak[0]], {
      payments: [
        { method: "credit_card", amount: "60,00" },
        { method: "pix", amount: "9,90" },
      ],
    })
    const first = openSales("/vendas/nova", device, session)
    await screen.findByLabelText(HOW_MANY)
    await pickOption(first.user, device, HOW_MANY, "3x")
    cleanup()

    const app = openSales("/vendas/nova", device, session)
    await screen.findByRole("button", { name: "Finalizar venda" })
    await finish(app.user)

    await findToast(`Venda finalizada: ${shownBrl(6990)}`)
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 6000, card_installments: 3 },
        { method: "pix", amount_cents: 990 },
      ],
    })
    const paid = await screen.findByRole("list", { name: "Pagamento" })
    expect(within(paid).getAllByRole("listitem")[0]).toHaveTextContent(
      `Cartão de crédito em 3x · ${shownBrl(6000)}`
    )
  })
})

it("charges InfinitePay in the number she already gave, asked once", async () => {
  const { session, kaiak } = chargingSession()
  saveDraft(session, [kaiak[0]], {
    payments: [{ method: "credit_card", amount: "", cardInstallments: 4 }],
  })
  const app = openCharging(session, { charging: ON_PHONE })

  await app.user.click(
    await screen.findByRole("button", {
      name: spaced(`Cobrar ${shownBrl(6990)}`),
    })
  )

  expect(
    await screen.findByRole("link", { name: "Abrir InfinitePay" })
  ).toBeVisible()
  expect(session.sales.requestsTo("createCardCharge")[0]?.body).toMatchObject({
    installments: 4,
  })
})

describe("a customer pays their fiado by credit card", () => {
  it("asks in how many times and shows it in the receipt and the account", async () => {
    const { session, kaiak } = chargingSession()
    session.sales
      .withCustomer({ id: "c-maria", name: "Maria Souza", phone: null })
      .withSale({
        store: "Natal",
        codes: [kaiak[0] ?? ""],
        customerId: "c-maria",
        payments: [
          {
            method: "fiado",
            amount_cents: 6990,
            installments: { count: 1, first_due_on: dayFromToday(10) },
          },
        ],
      })
    const app = openSales("/vendas/clientes/c-maria", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Receber pagamento" })
    )
    const overlay = await screen.findByRole("dialog", {
      name: "Receber pagamento",
    })
    expect(within(overlay).queryByLabelText(HOW_MANY)).toBeNull()
    await app.user.selectOptions(
      within(overlay).getByLabelText("Forma de pagamento"),
      "credit_card"
    )
    expect(within(overlay).getByLabelText(HOW_MANY)).toHaveValue("1")
    await app.user.selectOptions(within(overlay).getByLabelText(HOW_MANY), "2")
    await app.user.click(
      within(overlay).getByRole("button", { name: "Receber pagamento" })
    )

    const receipt = await screen.findByRole("dialog", {
      name: "Pagamento recebido",
    })
    expect(receipt).toHaveTextContent("Cartão de crédito em 2x")
    const [request] = session.sales.requestsTo("receivePayment")
    expect(request?.body).toMatchObject({
      method: "credit_card",
      card_installments: 2,
    })
    const payments = await screen.findByRole("list", {
      name: "Pagamentos recebidos",
      hidden: true,
    })
    expect(payments).toHaveTextContent("Cartão de crédito em 2x")
  })
})
