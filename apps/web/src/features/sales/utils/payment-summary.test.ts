import { describe, expect, it } from "vitest"

import type { RowCharge } from "./charge-state"
import { paymentSummary } from "./payment-summary"
import { newSaleDraft, type SaleDraft } from "./sale-draft"
import { UNCHOSEN_ROW, type PaymentRow } from "./sale-money"
import { saleProblem } from "./sale-request"

const TODAY = "2026-12-27"
const MARIA = { id: "c-1", name: "Maria" }

const FIADO: PaymentRow = {
  method: "fiado",
  amount: "",
  installments: { count: 3, firstDueOn: "2027-01-27" },
}

const CHARGE: RowCharge = {
  key: "k-1",
  amountCents: 10_000,
  installments: 3,
  id: "charge-1",
  orderRef: "ss-1",
  opened: true,
  status: "approved",
  saleId: null,
}

/** One item of R$ 100,00. */
function saleOf(change: Partial<SaleDraft>): SaleDraft {
  return {
    ...newSaleDraft(() => "key-1"),
    storeId: "store-natal",
    lines: [
      {
        code: "7K3QX9M",
        variant: {
          id: "v-kaiak",
          label: "25 ml",
          product: { id: "p-kaiak", name: "Kaiak", brand: null },
        },
        lot: { id: "lot-1", code: null, expires_on: null },
        priceCents: 10_000,
        photoUrl: null,
      },
    ],
    ...change,
  }
}

const paidBy = (...payments: PaymentRow[]) => saleOf({ payments })
const charged = (status: RowCharge["status"]): PaymentRow => ({
  method: "credit_card",
  amount: "100,00",
  charge: { ...CHARGE, status },
})

describe("paymentSummary", () => {
  it.each<[string, SaleDraft]>([
    ["Pix", paidBy({ method: "pix", amount: "" })],
    ["Dinheiro", paidBy({ method: "cash", amount: "" })],
    ["Cartão de débito", paidBy({ method: "debit_card", amount: "" })],
    ["Cartão de crédito em 1x", paidBy({ method: "credit_card", amount: "" })],
    [
      "Cartão de crédito em 3x",
      paidBy({ method: "credit_card", amount: "", cardInstallments: 3 }),
    ],
    ["Cartão de crédito em 3x", paidBy(charged("approved"))],
    ["Fiado em 3 parcelas", { ...paidBy(FIADO), customer: MARIA }],
    [
      "Pix e cartão",
      paidBy(
        { method: "pix", amount: "40" },
        { method: "credit_card", amount: "60" }
      ),
    ],
    [
      "Dinheiro, 2 cartões e fiado",
      {
        ...paidBy(
          { method: "cash", amount: "10" },
          { method: "debit_card", amount: "20" },
          { method: "credit_card", amount: "30" },
          { ...FIADO, amount: "40" }
        ),
        customer: MARIA,
      },
    ],
    ["Nada a receber", saleOf({ discount: { kind: "percent", text: "100" } })],
  ])("names a payment that closes the sale: %s", (text, draft) => {
    expect(paymentSummary(draft)).toEqual({ text, todo: false })
    // What it calls paid can go.
    expect(saleProblem(draft, TODAY)).toBeNull()
  })

  it.each<[string, SaleDraft]>([
    ["Escolha o pagamento", paidBy(UNCHOSEN_ROW)],
    [
      "Escolha o pagamento",
      paidBy({ method: "pix", amount: "40" }, UNCHOSEN_ROW),
    ],
    [
      "Falta R$\u00a060,00",
      paidBy({ method: "pix", amount: "40" }, { method: "cash", amount: "" }),
    ],
    [
      "R$\u00a010,00 a mais",
      paidBy({ method: "pix", amount: "40" }, { method: "cash", amount: "70" }),
    ],
    [
      "Falta um valor",
      paidBy({ method: "pix", amount: "100" }, { method: "cash", amount: "" }),
    ],
    ["Fiado: escolha o cliente", paidBy(FIADO)],
    ["Resolva a cobrança", paidBy(charged("declined"))],
    [
      "Falta R$\u00a05,00",
      saleOf({
        payments: [{ ...charged("approved") }],
        lines: saleOf({}).lines.map((line) => ({
          ...line,
          priceCents: 10_500,
        })),
      }),
    ],
    [
      "Corrija o desconto",
      saleOf({ discount: { kind: "percent", text: "101" } }),
    ],
  ])("else says what is missing: %s", (text, draft) => {
    expect(paymentSummary(draft)).toEqual({ text, todo: true })
    expect(saleProblem(draft, TODAY)).not.toBeNull()
  })

  it("names what is being asked for, or that there is nothing yet", () => {
    expect(paymentSummary(newSaleDraft()).text).toBe("Nenhum item ainda")
    expect(paymentSummary(paidBy(charged("open"))).text).toBe(
      "Cartão de crédito em 3x"
    )
    expect(paymentSummary(saleOf({ uncertain: true, sent: "link" })).text).toBe(
      "Link de pagamento"
    )
  })
})
