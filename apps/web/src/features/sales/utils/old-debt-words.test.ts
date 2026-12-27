import { describe, expect, it } from "vitest"

import { oldDebtAccount, oldDebtView } from "@/testing/old-debt-fixtures"
import type { OldDebtView } from "@/types/api"

import {
  deadlineWords,
  isOwing,
  oldDebtAllocationWords,
  oldDebtName,
  oldDebtStateWords,
  partOfOldDebt,
  settlingWords,
  standingOldDebt,
} from "./old-debt-words"

const VOIDED: Partial<OldDebtView> = {
  state: "voided",
  open_cents: 0,
  voided: {
    voided_at: "2026-12-27T16:00:00Z",
    voided_by: { id: "u-ana", display_name: "Ana" },
    reason: null,
  },
}

const allocation = { old_debt_id: "old-1", as_of: "2026-12-21" }

describe("an old debt in words", () => {
  it("names it by its balance's day, and its deadline", () => {
    expect(oldDebtName("2026-12-21")).toBe("Dívida antiga, saldo de 21/12/2026")
    expect(deadlineWords("2027-01-31")).toBe("Prazo 31/01/2027")
    expect(deadlineWords(null)).toBe("Sem prazo")
  })

  it.each<[Partial<OldDebtView>, string]>([
    [{}, "Em aberto"],
    [{ paid_cents: 1000 }, "Em aberto · pago R$ 10,00"],
    [{ state: "late", days_late: 1 }, "Atrasada há 1 dia"],
    [
      { state: "late", days_late: 12, paid_cents: 1000 },
      "Atrasada há 12 dias · pago R$ 10,00",
    ],
    [{ state: "paid", paid_cents: 15_000 }, "Paga"],
    [VOIDED, "Anulada em 27/12/2026 por Ana"],
    [{ state: "voided", voided: null }, "Anulada"],
  ])("%o → %s", (change, words) => {
    expect(oldDebtStateWords(oldDebtView(change)).replace(/\s/g, " ")).toBe(
      words
    )
  })

  it("says how much of it a payment settled", () => {
    const account = oldDebtAccount(oldDebtView())
    const part = { ...allocation, amount_cents: 5000 }
    const whole = { ...allocation, amount_cents: 15_000 }
    expect(partOfOldDebt(part, account)).toBe(15_000)
    expect(partOfOldDebt(whole, account)).toBeUndefined()
    expect(partOfOldDebt(part, oldDebtAccount())).toBeUndefined()
    expect(oldDebtAllocationWords(part, account).replace(/\s/g, " ")).toBe(
      "Dívida antiga, saldo de 21/12/2026 · R$ 50,00 de R$ 150,00"
    )
    expect(oldDebtAllocationWords(whole, account).replace(/\s/g, " ")).toBe(
      "Dívida antiga, saldo de 21/12/2026 · R$ 150,00"
    )
  })
})

describe("which old debts count", () => {
  it("owes open and late ones", () => {
    const states = ["open", "late", "paid", "voided"] as const
    expect(states.map((state) => isOwing({ state }))).toEqual([
      true,
      true,
      false,
      false,
    ])
  })

  it("stands in its store unless voided, paid ones too", () => {
    const paid = oldDebtView({ state: "paid" })
    expect(standingOldDebt(oldDebtAccount(paid), "store-natal")).toBe(paid)
    expect(standingOldDebt(oldDebtAccount(paid), "store-x")).toBeUndefined()
    const voided = oldDebtAccount(oldDebtView(VOIDED))
    expect(standingOldDebt(voided, "store-natal")).toBeUndefined()
  })

  it("says what a payment settles first", () => {
    const debt = oldDebtView()
    expect(settlingWords(oldDebtAccount())).toBe(
      "O pagamento quita as parcelas mais antigas primeiro."
    )
    expect(settlingWords(oldDebtAccount(debt))).toBe(
      "O pagamento abate a dívida antiga."
    )
    expect(
      settlingWords(oldDebtAccount(debt, oldDebtView({ id: "old-2" })))
    ).toBe("O pagamento abate as dívidas antigas.")
  })
})
