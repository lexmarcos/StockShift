import { describe, expect, it } from "vitest"

import { paymentMethodLabel, OFFERED_METHODS } from "./payment-methods"
import { newSaleDraft, type SaleDraft } from "./sale-draft"
import { saleProblem, saleRequest } from "./sale-request"
import { paymentWords, receivedCents, signedBrl } from "./sale-words"

function draftWith(change: Partial<SaleDraft>): SaleDraft {
  return {
    ...newSaleDraft(() => "key-1"),
    storeId: "store-natal",
    lines: [
      {
        code: "7K3QX9M",
        variant: {
          id: "v-sab",
          label: null,
          product: { id: "p-sab", name: "Sabonete", brand: null },
        },
        lot: { id: "lot-1", code: null, expires_on: null },
        priceCents: 990,
        photoUrl: null,
      },
    ],
    ...change,
  }
}

describe("saleRequest", () => {
  it("sends codes and payments, never prices", () => {
    expect(saleRequest(draftWith({}))).toEqual({
      store_id: "store-natal",
      idempotency_key: "key-1",
      unit_codes: ["7K3QX9M"],
      customer_id: null,
      discount: null,
      payments: [{ method: "pix", amount_cents: 990 }],
    })
  })

  it("sends the customer and the discount", () => {
    expect(
      saleRequest(
        draftWith({
          customer: { id: "c-1", name: "Maria" },
          discount: { kind: "cents", text: "0,90" },
        })
      )
    ).toMatchObject({
      customer_id: "c-1",
      discount: { cents: 90 },
      payments: [{ method: "pix", amount_cents: 900 }],
    })
  })

  it("says what's missing", () => {
    expect(saleProblem(draftWith({ lines: [] }))).toBe(
      "Leia a etiqueta de cada item vendido."
    )
    expect(saleProblem(draftWith({ storeId: null }))).toBe(
      "Escolha a loja da venda."
    )
    expect(
      saleProblem(draftWith({ discount: { kind: "percent", text: "200" } }))
    ).toMatch(/^Desconto em %/)
    expect(saleProblem(draftWith({}))).toBeNull()
  })
})

describe("payment words", () => {
  it("offers every method but fiado, which keeps its name", () => {
    expect(OFFERED_METHODS.map((m) => m.label)).toEqual([
      "Dinheiro",
      "Pix",
      "Cartão de débito",
      "Cartão de crédito",
    ])
    expect(paymentMethodLabel("fiado")).toBe("Fiado")
  })

  it("names payments and counts only what was received", () => {
    expect(paymentWords({ method: "credit_card", amount_cents: 15_990 })).toBe(
      "Cartão de crédito · R$\u00a0159,90"
    )
    expect(
      receivedCents([
        { method: "pix", amount_cents: 100 },
        { method: "fiado", amount_cents: 900 },
      ])
    ).toBe(100)
    expect(signedBrl(-3000)).toBe("− R$\u00a030,00")
  })
})
