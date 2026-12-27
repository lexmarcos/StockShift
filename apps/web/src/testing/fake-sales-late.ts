import { HttpResponse } from "msw"

import type {
  SalesCall,
  SalesCustomerRoutes,
} from "@/testing/fake-sales-customers"
import { lateDays } from "@/testing/fake-sales-fiado-rules"
import type { LateCustomer } from "@/types/api"

/** One thing still owed: an installment or an old debt (maybe without a deadline). */
export type OwedDebt = {
  customerId: string
  storeId: string
  dueOn: string | null
  owed: number
  oldDebt: boolean
}

function cents(debts: readonly OwedDebt[]): number {
  return debts.reduce((sum, debt) => sum + debt.owed, 0)
}

/** What of `debts` is past due on `today`, as the API counts it (`OWING`). */
export function lateFigures(debts: readonly OwedDebt[], today: string) {
  const late = debts.filter((d) => d.dueOn !== null && d.dueOn < today)
  return {
    balance_cents: cents(debts),
    late_cents: cents(late),
    late_installments: late.filter((debt) => !debt.oldDebt).length,
    late_old_debts: late.filter((debt) => debt.oldDebt).length,
    oldest_due_on: late.map((debt) => debt.dueOn ?? "").toSorted()[0] ?? null,
  }
}

/**
 * `GET /receivables/late` of FakeSalesApi (apps/api sales `accounts.rs`
 * `list_late`): customers with something past due among `debts`, the
 * longest overdue first, `size` per page.
 */
export function latePage(
  call: SalesCall,
  source: {
    debts: readonly OwedDebt[]
    customers: SalesCustomerRoutes
    size: number
  }
): Response {
  const { debts, customers, size } = source
  const items = [...new Set(debts.map((debt) => debt.customerId))]
    .flatMap((id): LateCustomer[] => {
      const customer = customers.find(id)
      const { oldest_due_on, ...figures } = lateFigures(
        debts.filter((debt) => debt.customerId === id),
        call.today
      )
      if (!customer || oldest_due_on === null) return []
      return [
        {
          customer: { id: customer.id, name: customer.name },
          phone: customer.phone,
          ...figures,
          oldest_due_on,
          days_late: lateDays(oldest_due_on, call.today),
        },
      ]
    })
    .toSorted(
      (a, b) =>
        a.oldest_due_on.localeCompare(b.oldest_due_on) ||
        a.customer.id.localeCompare(b.customer.id)
    )
  const offset = Number(call.query.get("cursor") ?? "0")
  const next = offset + size < items.length ? String(offset + size) : null
  return HttpResponse.json({
    items: items.slice(offset, offset + size),
    next_cursor: next,
  })
}
