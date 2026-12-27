import { describe, expect, it } from "vitest"

import { lateDebtWords } from "./late-debt-words"

describe("lateDebtWords", () => {
  it.each([
    [1, 0, "1 parcela atrasada"],
    [2, 0, "2 parcelas atrasadas"],
    [0, 1, "Dívida antiga atrasada"],
    [0, 2, "2 dívidas antigas atrasadas"],
    [1, 1, "Dívida antiga e 1 parcela atrasadas"],
    [3, 2, "2 dívidas antigas e 3 parcelas atrasadas"],
  ])("%i installments, %i old debts", (installments, old, words) => {
    expect(
      lateDebtWords({ late_installments: installments, late_old_debts: old })
    ).toBe(words)
  })
})
