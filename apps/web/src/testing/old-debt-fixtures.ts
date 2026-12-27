import type { OldDebtCard } from "@/features/sales/utils/old-debt-card"
import type { CustomerAccount, OldDebtView } from "@/types/api"

// Paper cards and old debts of invented people, for unit and route tests.
// Never a real card: they are customers' personal data.

/**
 * Rita Campos's card, confirmed, for Natal: R$ 40,00 owed before it, a
 * R$ 120,00 purchase and a R$ 10,00 payment, so R$ 150,00 on 01/03/2026,
 * no deadline, one question left that blocks nothing.
 *
 * @example cardData({ store: "Janduís" })
 */
export function cardData(change: Partial<OldDebtCard> = {}): OldDebtCard {
  return {
    version: 1,
    source_file: "ficha-de-teste.jpg",
    status: "confirmed",
    customer: { name: "Rita Campos", phone: "84991112222" },
    store: "Natal",
    opening_cents: 4000,
    opening_note: "Ficha anterior",
    lines: [
      {
        kind: "purchase",
        amount_cents: 12_000,
        date: "2026-02-10",
        written: "10/2 kit 120",
        description: "Kit de banho",
        confidence: "high",
      },
      {
        kind: "payment",
        amount_cents: 1000,
        date: null,
        written: "pg 10",
        description: null,
        confidence: "medium",
      },
    ],
    written_balances: [{ after_line: 2, amount_cents: 15_000 }],
    balance_cents: 15_000,
    balance_date: "2026-03-01",
    due_on: null,
    questions: [
      { text: "O dia do pagamento está apagado.", line: 2, blocks: false },
    ],
    ...change,
  }
}

/** `content` as a file she chooses: text as it is, anything else as JSON. */
export function cardFile(content: unknown, name = "rita.json"): File {
  const text = typeof content === "string" ? content : JSON.stringify(content)
  return new File([text], name, { type: "application/json" })
}

/** An open R$ 150,00 debt of 21/12/2026 in Natal, nothing paid, no deadline. */
export function oldDebtView(change: Partial<OldDebtView> = {}): OldDebtView {
  return {
    id: "old-1",
    customer_id: "c-rita",
    store: { id: "store-natal", name: "Natal" },
    opening_cents: 15_000,
    amount_cents: 15_000,
    paid_cents: 0,
    open_cents: 15_000,
    as_of: "2026-12-21",
    due_on: null,
    state: "open",
    days_late: 0,
    note: null,
    recorded_at: "2026-12-27T15:00:00Z",
    recorded_by: { id: "u-ana", display_name: "Ana" },
    voided: null,
    lines: [],
    ...change,
  }
}

/** Rita's account holding only `debts`. */
export function oldDebtAccount(...debts: OldDebtView[]): CustomerAccount {
  const owed = debts.reduce((sum, debt) => sum + debt.open_cents, 0)
  return {
    customer: {
      id: "c-rita",
      name: "Rita Campos",
      phone: null,
      archived: false,
      created_at: "2026-12-01T12:00:00Z",
    },
    balance_cents: owed,
    late_cents: 0,
    old_debts: debts,
    installments: [],
    payments: [],
  }
}
