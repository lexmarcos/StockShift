import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"
import type { CustomerAccount } from "@/types/api"

import { accountUntil, allocationWords, amountChoices } from "./account-words"
import { fiadoMessage, owedCents } from "./describe-fiado-error"
import { receiveErrorMessage, salesErrorMessage } from "./describe-sales-error"
import { installmentStateWords } from "./installment-words"
import { changeMethod, changeTerms, rowMethods } from "./payment-rows"
import { loadSaleDraft, newSaleDraft, type SaleDraft } from "./sale-draft"
import { PAYMENT_WORDS, settleRows, type PaymentRow } from "./sale-money"
import { saleRequest } from "./sale-request"
import { receivedCents } from "./sale-words"

const TODAY = "2026-12-10"

class MemoryStorage {
  readonly values = new Map<string, string>()
  getItem(key: string) {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.values.set(key, value)
  }
  removeItem(key: string) {
    this.values.delete(key)
  }
}

const FIADO: PaymentRow = {
  method: "fiado",
  amount: "",
  installments: { count: 3, firstDueOn: "2027-01-10" },
}

function draftWith(change: Partial<SaleDraft>): SaleDraft {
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

describe("fiado payment rows", () => {
  it("offers fiado only to a sale's rows, and to one row at most", () => {
    const rows: PaymentRow[] = [FIADO, { method: "pix", amount: "" }]
    const methods = (index: number, withFiado: boolean) =>
      rowMethods(rows, index, withFiado).map((m) => m.value)
    expect(methods(0, true)).toContain("fiado")
    expect(methods(1, true)).not.toContain("fiado")
    expect(methods(0, false)).not.toContain("fiado")
  })

  it("gives a new fiado row one installment next month, and drops the terms when it changes", () => {
    const rows = changeMethod(
      [{ method: "pix", amount: "50" }],
      0,
      "fiado",
      "2027-01-31"
    )
    expect(rows).toEqual([
      {
        method: "fiado",
        amount: "50",
        installments: { count: 1, firstDueOn: "2027-02-28" },
      },
    ])
    expect(changeTerms(rows, 0, { count: 4 })[0]).toMatchObject({
      installments: { count: 4, firstDueOn: "2027-02-28" },
    })
    expect(changeMethod(rows, 0, "cash", TODAY)).toEqual([
      { method: "cash", amount: "50" },
    ])
  })

  it("sends the terms on the fiado row only", () => {
    const rows: PaymentRow[] = [
      { method: "pix", amount: "40" },
      { ...FIADO, amount: "60" },
    ]
    expect(settleRows(rows, 10_000, PAYMENT_WORDS)).toEqual({
      ok: true,
      rows: [
        { method: "pix", amount_cents: 4000 },
        {
          method: "fiado",
          amount_cents: 6000,
          installments: { count: 3, first_due_on: "2027-01-10" },
        },
      ],
    })
  })
})

describe("saleRequest with fiado", () => {
  it("needs the customer, then terms the API takes", () => {
    const fiado = draftWith({ payments: [FIADO] })
    expect(saleRequest(fiado, TODAY)).toBe(
      "Fiado precisa de cliente: escolha quem vai pagar depois."
    )
    const maria = { id: "c-maria", name: "Maria" }
    expect(saleRequest({ ...fiado, customer: maria }, TODAY)).toMatchObject({
      customer_id: "c-maria",
      payments: [
        {
          method: "fiado",
          amount_cents: 10_000,
          installments: { count: 3, first_due_on: "2027-01-10" },
        },
      ],
    })
    expect(saleRequest({ ...fiado, customer: maria }, "2027-01-11")).toBe(
      "A primeira parcela vence entre 11/01/2027 e 11/01/2028."
    )
  })

  it("keeps the terms in the saved draft, and still reads a draft saved before fiado", () => {
    const storage = new MemoryStorage()
    const old = { ...draftWith({}), payments: [{ method: "cash", amount: "" }] }
    storage.setItem("stockshift:sale-draft:u1", JSON.stringify(old))
    expect(loadSaleDraft(storage, "u1").payments).toEqual(old.payments)
    const fiado = draftWith({ payments: [FIADO] })
    storage.setItem("stockshift:sale-draft:u1", JSON.stringify(fiado))
    expect(loadSaleDraft(storage, "u1").payments).toEqual([FIADO])
  })
})

describe("fiado words", () => {
  it("says an installment's state in words", () => {
    const base = {
      number: 1,
      due_on: "2026-11-28",
      amount_cents: 3333,
      paid_cents: 0,
      days_late: 0,
    }
    expect(installmentStateWords({ ...base, state: "paid" })).toBe("Paga")
    expect(installmentStateWords({ ...base, state: "voided" })).toBe(
      "Cancelada"
    )
    expect(installmentStateWords({ ...base, state: "open" })).toBe("Em aberto")
    expect(
      installmentStateWords({
        ...base,
        state: "late",
        days_late: 12,
        paid_cents: 1000,
      })
    ).toBe("Atrasada há 12 dias · pago R$ 10,00")
    expect(
      installmentStateWords({ ...base, state: "late", days_late: 1 })
    ).toBe("Atrasada há 1 dia")
  })

  it("counts what a cancellation gives back of the fiado", () => {
    const payments = [
      { method: "pix" as const, amount_cents: 4000 },
      { method: "fiado" as const, amount_cents: 6000 },
    ]
    expect(receivedCents(payments, 2000)).toBe(6000)
  })
})

describe("fiado errors (the API's details)", () => {
  it.each([
    [
      "the first installment is due on 2026-12-09; it must be between 2026-12-10 (the sale's date) and 2027-12-10",
      "A primeira parcela vence entre 10/12/2026 e 10/12/2027. Escolha outra data.",
    ],
    [
      "fiado of 2 cents can't be split into 3 installments of at least 1 cent",
      "R$ 0,02 não dá 3 parcelas de pelo menos R$ 0,01. Diminua as parcelas.",
    ],
    [
      "payments[0].installments.count must be 1..12, got 13",
      "Escolha de 1 a 12 parcelas.",
    ],
    [
      'payments[1].installments.first_due_on "2027-02-30" is not a date in YYYY-MM-DD form',
      "Escolha a data da primeira parcela.",
    ],
    [
      "payments has 2 fiado rows; put the whole fiado amount in one",
      "Use uma só forma Fiado, com todo o valor do fiado nela.",
    ],
    [
      "a payment of 5000 cents is more than the 3000 cents the customer owes",
      "O valor passa do que o cliente deve: R$ 30,00. Receba no máximo isso.",
    ],
    [
      "a payment of 5000 cents is more than the 0 cents the customer owes",
      "Este cliente não deve nada no fiado das suas lojas.",
    ],
    ["amount_cents must be > 0, got 0", "Informe um valor maior que zero."],
    [
      'method "fiado" is unknown, expected cash, pix, debit_card or credit_card',
      "Escolha como o cliente pagou.",
    ],
  ])("422 %s", (detail, message) => {
    expect(fiadoMessage(detail)).toBe(message)
    expect(salesErrorMessage(new ApiError(422, detail, null))).toBe(message)
  })

  it("reads the balance from an overpayment and words a reused payment key", () => {
    const over = new ApiError(
      422,
      "a payment of 5000 cents is more than the 3000 cents the customer owes",
      null
    )
    expect(owedCents(over)).toBe(3000)
    expect(
      owedCents(new ApiError(422, "amount_cents must be > 0, got 0", null))
    ).toBeNull()
    expect(
      receiveErrorMessage(
        new ApiError(
          409,
          "idempotency key k-1 was already used by another request",
          null
        )
      )
    ).toBe(
      "Não deu para registrar o pagamento. Toque em “Receber pagamento” de novo."
    )
  })
})

/** Installment `number` of a 3-installment sale, due the 10th from October. */
function line(
  number: number,
  state: "open" | "late" | "paid",
  paid = 0
): CustomerAccount["installments"][number] {
  return {
    sale_id: "sale-1",
    store: { id: "store-natal", name: "Natal" },
    sold_at: "2026-10-01T12:00:00Z",
    sold_on: "2026-10-01",
    installment_count: 3,
    installment: {
      number,
      due_on: `2026-${String(9 + number).padStart(2, "0")}-10`,
      amount_cents: 3333,
      paid_cents: paid,
      state,
      days_late: 0,
    },
  }
}

describe("account words", () => {
  const account: CustomerAccount = {
    customer: {
      id: "c-1",
      name: "Maria",
      phone: null,
      archived: false,
      created_at: "2026-10-01T12:00:00Z",
    },
    balance_cents: 5000,
    late_cents: 1666,
    old_debts: [],
    installments: [
      line(1, "paid", 3333),
      line(2, "late", 1667),
      line(3, "open"),
    ],
    payments: [],
  }

  it("suggests the late amount, then the next installment, then everything", () => {
    expect(amountChoices(account)).toEqual([
      { label: "Atrasado", cents: 1666 },
      { label: "Próxima parcela", cents: 3333 },
      { label: "Tudo", cents: 5000 },
    ])
    expect(
      amountChoices({ ...account, late_cents: 0, balance_cents: 3333 })
    ).toEqual([{ label: "Próxima parcela", cents: 3333 }])
  })

  it("counts only the sales made until the day of the payment", () => {
    const later = { ...line(1, "late", 1000), sale_id: "sale-2" }
    const both = {
      ...account,
      installments: [
        ...account.installments,
        { ...later, sold_on: "2026-10-20" },
      ],
      balance_cents: 7333,
      late_cents: 3999,
    }
    const then = accountUntil(both, "2026-10-19")
    expect(then.installments.map((each) => each.sale_id)).toEqual([
      "sale-1",
      "sale-1",
      "sale-1",
    ])
    expect([then.balance_cents, then.late_cents]).toEqual([4999, 1666])
    expect(accountUntil(both, "2026-10-20")).toBe(both)
    expect(accountUntil(both, "2026-09-30").balance_cents).toBe(0)
  })

  it("says which installment a payment settled, and when only part of it", () => {
    const allocation = {
      sale_id: "sale-1",
      number: 2,
      due_on: "2026-12-10",
      amount_cents: 1667,
    }
    expect(allocationWords(allocation, account)).toBe(
      "Parcela 2 de 3 · vencimento 10/12/2026 · R$ 16,67 de R$ 33,33"
    )
    expect(
      allocationWords({ ...allocation, amount_cents: 3333 }, account)
    ).toBe("Parcela 2 de 3 · vencimento 10/12/2026 · R$ 33,33")
  })
})
