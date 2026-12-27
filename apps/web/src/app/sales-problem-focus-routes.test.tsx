import { screen, waitFor } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import type { SaleDraft } from "@/features/sales/utils/sale-draft"
import {
  chargingSession,
  openCharging,
  saveDraft,
} from "@/testing/charge-fixtures"
import { preloadSalesRoutes } from "@/testing/sales-fixtures"

// "Finalizar venda" is pinned at the bottom: what stops it may be a screen
// away, so it takes the focus (and so comes into view). 2026-12-27: with a
// payment that didn't add up the button looked dead.

beforeAll(preloadSalesRoutes)

function openWith(draft: Partial<SaleDraft>, items = 1) {
  const { session, kaiak } = chargingSession()
  saveDraft(session, kaiak.slice(0, items), draft)
  return { session, kaiak, app: openCharging(session) }
}

async function finish(app: ReturnType<typeof openCharging>) {
  await app.user.click(
    await screen.findByRole("button", { name: "Finalizar venda" })
  )
}

/** The focused element is the message itself, or holds it. */
async function expectFocusOn(message: RegExp) {
  await waitFor(() => expect(document.activeElement).toHaveTextContent(message))
  expect(document.activeElement).not.toBe(document.body)
}

describe("what stops “Finalizar venda”", () => {
  it("takes the focus when the payment doesn't add up, on every try", async () => {
    const { app, session } = openWith({
      payments: [
        { method: "cash", amount: "10,00" },
        { method: "pix", amount: "20,00" },
      ],
    })
    await finish(app)
    await expectFocusOn(/^Falta R\$\s39,90 para completar o total\.$/)

    await finish(app)

    await expectFocusOn(/^Falta R\$\s39,90 para completar o total\.$/)
    expect(session.sales.requestsTo("createSale")).toHaveLength(0)
  })

  it("is the amount field when one has no amount", async () => {
    const { app } = openWith({
      payments: [
        { method: "cash", amount: "10,00" },
        { method: "pix", amount: "" },
      ],
    })
    await finish(app)

    await waitFor(() =>
      expect(screen.getAllByLabelText("Valor")[1]).toHaveFocus()
    )
    expect(document.activeElement).toHaveAccessibleDescription(
      "Informe o valor de cada forma de pagamento."
    )
  })

  it("is the missing items in an empty sale", async () => {
    const { app } = openWith({}, 0)
    await finish(app)

    await expectFocusOn(/^Leia a etiqueta de cada item vendido\.$/)
  })

  it("is the API's refusal once it comes", async () => {
    const { app, session, kaiak } = openWith({
      payments: [{ method: "pix", amount: "" }],
    })
    const [code = ""] = kaiak
    session.inventory.store.unitByCode(code).status = "sold"
    await finish(app)

    await expectFocusOn(new RegExp(`^A unidade ${code} já foi vendida`))
  })
})
