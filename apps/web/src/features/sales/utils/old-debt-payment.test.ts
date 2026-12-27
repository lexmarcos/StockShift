import { describe, expect, it } from "vitest"

import { oldDebtAccount, oldDebtView } from "@/testing/old-debt-fixtures"
import { MARIA_PAYMENT, mariaAccount } from "@/testing/receipt-fixtures"
import type { CustomerAccount, ReceivedPayment } from "@/types/api"

import { accountUntil, amountChoices, settledLines } from "./account-words"
import { paymentReceipt } from "./receipt-payment"
import { receiptText } from "./receipt-text"

const DEBT = oldDebtView({ customer_id: "c-maria" })

/** Maria's account with an old debt; R$ 50,00 of her payment settled it. */
function mixed(): { account: CustomerAccount; payment: ReceivedPayment } {
  return {
    account: { ...mariaAccount(true), old_debts: [DEBT] },
    payment: {
      ...MARIA_PAYMENT,
      amount_cents: 20_000,
      old_debt_allocations: [
        { old_debt_id: "old-1", as_of: "2026-12-21", amount_cents: 5000 },
      ],
    },
  }
}

describe("an old debt in the account", () => {
  it("is the next thing to collect, before any installment", () => {
    const account = { ...mariaAccount(false), old_debts: [DEBT] }
    expect(amountChoices({ ...account, balance_cents: 45_000 })).toEqual([
      { label: "Dívida antiga", cents: 15_000 },
      { label: "Tudo", cents: 45_000 },
    ])
  })

  it("counts from its balance's day on", () => {
    const late = oldDebtView({
      id: "old-2",
      as_of: "2026-12-01",
      state: "late",
      open_cents: 700,
    })
    const paid = oldDebtView({
      id: "old-3",
      as_of: "2026-12-01",
      state: "paid",
    })
    const account = oldDebtAccount(late, paid, DEBT)
    expect(accountUntil(account, "2026-12-21")).toBe(account)
    expect(accountUntil(account, "2026-12-20")).toMatchObject({
      balance_cents: 700,
      late_cents: 700,
      old_debts: [late, paid],
    })
  })
})

describe("a payment that settled an old debt", () => {
  it("lists it before the installments", () => {
    const { account, payment } = mixed()
    const lines = settledLines(payment, account)
    expect(lines.map((line) => line.words.replace(/\s/g, " "))[0]).toBe(
      "Dívida antiga, saldo de 21/12/2026 · R$ 50,00 de R$ 150,00"
    )
    expect(lines).toHaveLength(3)
    expect(new Set(lines.map((line) => line.key)).size).toBe(3)
  })

  it("comes first in the receipt, saying it was only part", () => {
    const { account, payment } = mixed()
    const text = receiptText(
      paymentReceipt(payment, account, {
        company: "Ana Cosméticos",
        today: "2027-01-15",
        stores: ["Natal"],
      })
    ).replace(/\u00a0/g, " ")
    expect(text).toContain("Dívida antiga, saldo de 21/12/2026")
    expect(text).toContain("parte da dívida de R$ 150,00")
    expect(text.indexOf("Dívida antiga")).toBeLessThan(
      text.indexOf("Parcela 1")
    )
  })
})
