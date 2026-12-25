import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { saleReceipt } from "@/features/sales/utils/receipt-sale"
import { receiptText } from "@/features/sales/utils/receipt-text"
import { shownBrl } from "@/testing/catalog-fixtures"
import { chargingSession } from "@/testing/charge-fixtures"
import { fiadoSale } from "@/testing/receipt-fixtures"
import type { Device } from "@/testing/render-app"
import { openSales, preloadSalesRoutes } from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

/** A Kaiak (R$ 69,90): R$ 60,00 on the card in 3x through InfinitePay, the rest in cash. */
function soldWithCharge() {
  const { session, kaiak } = chargingSession()
  session.sales.withCharge({
    store: "Natal",
    amountCents: 6000,
    installments: 3,
    aut: "QDSLRR",
  })
  const charge = session.sales.charges.latest()
  session.sales.withSale({
    id: "sale-1",
    store: "Natal",
    codes: [kaiak[0] ?? ""],
    payments: [
      { method: "credit_card", amount_cents: 6000, charge_id: charge.id },
      { method: "cash", amount_cents: 990 },
    ],
  })
  return session
}

describe.each<Device>(["phone", "desktop"])(
  "a sale paid with InfinitePay (%s)",
  (device) => {
    it("names the charge under its payment only", async () => {
      openSales("/vendas/sale-1", device, soldWithCharge())

      const payments = await screen.findByRole("list", { name: "Pagamento" })
      const [card, cash] = within(payments).getAllByRole("listitem")
      expect(card).toHaveTextContent("InfinitePay · autorização QDSLRR")
      expect(cash).not.toHaveTextContent("InfinitePay")
    })

    it("says where the card money goes back when cancelling", async () => {
      const session = soldWithCharge()
      const app = openSales("/vendas/sale-1", device, session)
      await app.user.click(
        await screen.findByRole("button", { name: "Cancelar venda" })
      )

      const dialog = await screen.findByRole("dialog")
      expect(
        within(dialog).getByText(
          `${shownBrl(6000)} foram cobrados no InfinitePay: devolva pelo app dele. O StockShift só anota a devolução.`
        )
      ).toBeVisible()
      await app.user.click(
        within(dialog).getByRole("button", { name: "Cancelar venda" })
      )
      await waitFor(() =>
        expect(session.sales.requestsTo("cancelSale")[0]?.body).toEqual({
          refunds: [
            { method: "credit_card", amount_cents: 6000 },
            { method: "cash", amount_cents: 990 },
          ],
          reason: null,
        })
      )
    })
  }
)

describe("the receipt of a card charged in installments", () => {
  it("says how many, and never the codes", () => {
    const sale = fiadoSale({
      total_cents: 30_000,
      fiado: null,
      payments: [
        {
          method: "credit_card",
          amount_cents: 30_000,
          card_installments: 3,
          charge: {
            id: "charge-1",
            installments: 3,
            nsu: "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a",
            aut: "QDSLRR",
            card_brand: "visa",
          },
        },
      ],
    })

    const text = receiptText(saleReceipt(sale, "Ana Cosméticos"))

    expect(text).toContain("Cartão de crédito em 3x")
    for (const hidden of ["QDSLRR", "3e8c3b1e", "visa", "InfinitePay"])
      expect(text).not.toContain(hidden)
  })
})
