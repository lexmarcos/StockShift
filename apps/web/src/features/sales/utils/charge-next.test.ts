import { describe, expect, it } from "vitest"

import {
  missingBeforeSale,
  missingOnceApproved,
  otherMoneyWords,
  rowToCharge,
} from "./charge-next"
import { startCharge } from "./charge-rows"
import { installmentsProblem } from "./charge-terms"
import { newSaleDraft, type SaleDraft } from "./sale-draft"
import type { PaymentRow } from "./sale-money"

const TODAY = "2026-12-27"
const CREDIT: PaymentRow = { method: "credit_card", amount: "60,00" }
const DEBIT: PaymentRow = { method: "debit_card", amount: "40,00" }
const PIX: PaymentRow = { method: "pix", amount: "40,00" }

/** One item of R$ 100,00 paid by `payments`. */
function draftOf(
  payments: PaymentRow[],
  change: Partial<SaleDraft> = {}
): SaleDraft {
  return {
    ...newSaleDraft(() => "sale-key"),
    storeId: "store-natal",
    lines: [
      {
        code: "7K3QX9M",
        variant: {
          id: "v-1",
          label: null,
          product: { id: "p-1", name: "Kaiak", brand: null },
        },
        lot: { id: "lot-1", code: null, expires_on: null },
        priceCents: 10_000,
        photoUrl: null,
      },
    ],
    payments,
    ...change,
  }
}

const charging = (rows: PaymentRow[]) =>
  startCharge(rows, 0, { key: "k-1", amountCents: 6000, installments: 1 })

/** What lacks once the R$ 60,00 card is approved, beside `rest`. */
const after = (rest: PaymentRow[], change: Partial<SaleDraft> = {}) =>
  missingOnceApproved(
    draftOf(charging([CREDIT, ...rest]), change),
    "k-1",
    true,
    TODAY
  )

describe("rowToCharge", () => {
  it("is the first card nobody charged, here or elsewhere", () => {
    expect(rowToCharge(draftOf([PIX, CREDIT]), true)).toBe(1)
    expect(rowToCharge(draftOf([CREDIT, DEBIT]), true)).toBe(0)
    expect(
      rowToCharge(draftOf([{ ...CREDIT, otherMachine: true }, DEBIT]), true)
    ).toBe(1)
    expect(rowToCharge(draftOf(charging([CREDIT, DEBIT])), true)).toBe(1)
    expect(
      rowToCharge(draftOf([{ ...CREDIT, otherMachine: true }]), true)
    ).toBe(-1)
  })

  it("is none on a computer, with nothing to pay, or once the sale was sent", () => {
    expect(rowToCharge(draftOf([CREDIT]), false)).toBe(-1)
    expect(rowToCharge(draftOf([CREDIT], { lines: [] }), true)).toBe(-1)
    expect(rowToCharge(draftOf([CREDIT], { uncertain: true }), true)).toBe(-1)
  })
})

describe("what the sale lacks", () => {
  it("counts a card nobody charged only where it can be charged", () => {
    const cards = draftOf([CREDIT, DEBIT])
    expect(missingBeforeSale(cards, true, TODAY)).toMatch(
      /^Falta cobrar R\$\s60,00 no cartão de crédito\.$/
    )
    expect(missingBeforeSale(cards, false, TODAY)).toBeNull()
  })

  it("is judged as if the charge had been approved", () => {
    expect(after([PIX])).toBeNull()
    expect(after([DEBIT])).toMatch(/^Falta cobrar R\$\s40,00/)
    expect(after([])).toMatch(/^Falta R\$\s40,00 para completar o total/)
    const fiado: PaymentRow = {
      method: "fiado",
      amount: "40,00",
      installments: { count: 1, firstDueOn: "2027-01-27" },
    }
    expect(after([fiado])).toMatch(/cliente/)
    expect(after([fiado], { customer: { id: "c", name: "Maria" } })).toBeNull()
  })
})

it("names the cash and Pix received with the card, and nothing else", () => {
  expect(otherMoneyWords(draftOf(charging([CREDIT, DEBIT])))).toBeNull()
  expect(
    otherMoneyWords(
      draftOf(
        charging([
          CREDIT,
          { method: "pix", amount: "30,00" },
          { method: "cash", amount: "10,00" },
        ])
      )
    )
  ).toMatch(/^R\$\s30,00 no Pix e R\$\s10,00 em dinheiro$/)
})

it("refuses installments under R$ 1,00 each", () => {
  expect(installmentsProblem(300, 3)).toBeNull()
  expect(installmentsProblem(299, 3)).toMatch(/Escolha menos vezes\.$/)
})
