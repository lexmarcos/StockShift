import { describe, expect, it } from "vitest"

import {
  cardWords,
  OFFERED_METHODS,
  paymentMethodLabel,
} from "./payment-methods"
import { newSaleDraft, type SaleDraft } from "./sale-draft"
import { UNCHOSEN_ROW } from "./sale-money"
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
    payments: [{ method: "pix", amount: "" }],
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

  it("says in how many times a credit card was made, 1 when nobody said", () => {
    const request = saleRequest(
      draftWith({
        payments: [
          { method: "credit_card", amount: "5,00", cardInstallments: 3 },
          { method: "credit_card", amount: "4,00" },
          { method: "debit_card", amount: "0,90" },
        ],
      })
    )
    expect(request).toMatchObject({
      payments: [
        { method: "credit_card", amount_cents: 500, card_installments: 3 },
        { method: "credit_card", amount_cents: 400, card_installments: 1 },
        { method: "debit_card", amount_cents: 90 },
      ],
    })
    expect(JSON.stringify(request)).not.toContain('"card_installments":null')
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
    expect(saleProblem(draftWith({ payments: [UNCHOSEN_ROW] }))).toBe(
      "Escolha a forma de pagamento."
    )
    expect(saleProblem(draftWith({}))).toBeNull()
  })

  it("asks for no method when the discount covers the sale", () => {
    const free = draftWith({
      discount: { kind: "percent", text: "100" },
      payments: [UNCHOSEN_ROW],
    })
    expect(saleRequest(free)).toMatchObject({ payments: [] })
  })
})

describe("payment words", () => {
  it("tells a credit card at once from one nobody recorded", () => {
    expect(cardWords("credit_card", 3)).toBe("Cartão de crédito em 3x")
    expect(cardWords("credit_card", 1)).toBe("Cartão de crédito em 1x")
    expect(cardWords("credit_card", null)).toBe("Cartão de crédito")
    expect(cardWords("debit_card", 1)).toBe("Cartão de débito")
  })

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
