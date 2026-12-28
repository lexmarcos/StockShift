import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import { textProblem } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import type {
  SalesCall,
  SalesCustomerRoutes,
  SalesOn,
} from "@/testing/fake-sales-customers"
import { lateDays } from "@/testing/fake-sales-fiado-rules"
import {
  oldDebtBody,
  oldDebtDayProblem,
  oldDebtProblem,
  type FakeOldDebtBody,
} from "@/testing/fake-sales-old-debt-rules"
import { keyMade, keyReused, sameFacts } from "@/testing/fake-used-key"
import type {
  InstallmentState,
  OldDebtAllocationView,
  OldDebtLineView,
  OldDebtView,
  UserRef,
} from "@/types/api"

// Old debts of FakeSalesApi (apps/api sales `app/old_debts.rs`, migration
// 0036): recording one per customer and store, voiding one nothing settled,
// and what customer payments settle of them, before any installment. The
// fiado book reads them into the account, the late list and the report.

type StoredOldDebt = {
  id: string
  key: string
  customerId: string
  storeId: string
  opening: number
  amount: number
  asOf: string
  dueOn: string | null
  note: string | null
  lines: OldDebtLineView[]
  recordedAt: string
  by: UserRef
  voided: {
    voided_at: string
    voided_by: UserRef
    reason: string | null
  } | null
}

type Reaches = (storeId: string) => boolean

/** An old debt someone recorded before the test (`FakeSalesApi.withOldDebt`). */
export type OldDebtFixture = {
  id?: string
  customerId: string
  store: string
  amountCents: number
  asOf: string
  dueOn?: string | null
  note?: string | null
  /** With `lines`, what was owed before them; else the whole amount. */
  openingCents?: number
  lines?: OldDebtLineView[]
}

const voidBody = z.strictObject({ reason: z.string().nullable().optional() })

/** `Authorized<SalesCancel>`: old debts create or forgive what is owed. */
function needsCancel(call: SalesCall): Response | null {
  return call.me.permissions.includes("sales.cancel")
    ? null
    : problem(403, "missing permission sales.cancel")
}

function callerOf(call: SalesCall): UserRef {
  return { id: call.me.user_id, display_name: call.me.display_name }
}

export class SalesOldDebtBook {
  readonly debts: StoredOldDebt[] = []
  readonly allocations: Array<{
    paymentId: string
    debtId: string
    amount: number
  }> = []
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes

  constructor(store: InventoryStore, customers: SalesCustomerRoutes) {
    this.store = store
    this.customers = customers
  }

  handlers(on: SalesOn): HttpHandler[] {
    return [
      on("post", "/customers/:id/old-debts", "recordOldDebt", (c) =>
        this.record(c)
      ),
      on("post", "/customers/:id/old-debts/:debt/void", "voidOldDebt", (c) =>
        this.void(c)
      ),
    ]
  }

  seed(fixture: OldDebtFixture, today: string): void {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store) throw new Error(`FakeSalesApi has no store "${fixture.store}"`)
    const body: FakeOldDebtBody = {
      store_id: store.id,
      idempotency_key: this.store.nextId("seed-old-debt-key"),
      opening_cents:
        fixture.openingCents ?? (fixture.lines ? 0 : fixture.amountCents),
      amount_cents: fixture.amountCents,
      as_of: fixture.asOf,
      due_on: fixture.dueOn ?? null,
      note: fixture.note ?? null,
      lines: fixture.lines ?? [],
    }
    const wrong = oldDebtProblem(body) ?? oldDebtDayProblem(body, today)
    if (wrong)
      throw new Error(`FakeSalesApi can't seed that old debt: ${wrong}`)
    const by = { id: "seeder", display_name: "Outra gerente" }
    const debt = this.add(body, { customerId: fixture.customerId, by, today })
    if (fixture.id) debt.id = fixture.id
  }

  /** Everyone's still owed, whatever the store. */
  owing(): Array<StoredOldDebt & { owed: number }> {
    return this.debts
      .map((debt) => ({ ...debt, owed: this.owedOn(debt) }))
      .filter((debt) => debt.owed > 0)
  }

  /** `SettlingOrder`: the balance's day, then the id. */
  private inOrder(debts: readonly StoredOldDebt[]): StoredOldDebt[] {
    return debts.toSorted(
      (a, b) => a.asOf.localeCompare(b.asOf) || a.id.localeCompare(b.id)
    )
  }

  /** What a payment from the customer may settle, in the order it does. */
  open(customerId: string, reaches: Reaches): StoredOldDebt[] {
    return this.inOrder(this.debts).filter(
      (debt) =>
        debt.customerId === customerId &&
        reaches(debt.storeId) &&
        this.owedOn(debt) > 0
    )
  }

  /** Settles `debts` in order with the payment; what is left of it. */
  settle(
    paymentId: string,
    debts: readonly StoredOldDebt[],
    cents: number
  ): number {
    let left = cents
    for (const debt of debts) {
      const amount = Math.min(left, this.owedOn(debt))
      if (amount === 0) break
      left -= amount
      this.allocations.push({ paymentId, debtId: debt.id, amount })
    }
    return left
  }

  /** A payment's allocations the reader reaches, in settling order. */
  settledBy(paymentId: string, reaches: Reaches): OldDebtAllocationView[] {
    return this.inOrder(this.debts)
      .filter((debt) => reaches(debt.storeId))
      .flatMap((debt) =>
        this.allocations
          .filter((a) => a.paymentId === paymentId && a.debtId === debt.id)
          .map((a) => ({
            old_debt_id: debt.id,
            as_of: debt.asOf,
            amount_cents: a.amount,
          }))
      )
  }

  /** The customer's, voided and paid ones too, as the account lists them. */
  viewsOf(customerId: string, reaches: Reaches, today: string): OldDebtView[] {
    return this.inOrder(this.debts)
      .filter((d) => d.customerId === customerId && reaches(d.storeId))
      .map((debt) => this.view(debt, today))
  }

  private paidOn(debt: StoredOldDebt): number {
    return this.allocations
      .filter((a) => a.debtId === debt.id)
      .reduce((sum, a) => sum + a.amount, 0)
  }

  owedOn(debt: StoredOldDebt): number {
    return debt.voided ? 0 : debt.amount - this.paidOn(debt)
  }

  private stateOf(debt: StoredOldDebt, today: string): InstallmentState {
    if (debt.voided) return "voided"
    if (this.owedOn(debt) === 0) return "paid"
    return debt.dueOn !== null && debt.dueOn < today ? "late" : "open"
  }

  private view(debt: StoredOldDebt, today: string): OldDebtView {
    const state = this.stateOf(debt, today)
    return {
      id: debt.id,
      customer_id: debt.customerId,
      store: this.store.storeRef(debt.storeId) ?? {
        id: debt.storeId,
        name: "?",
      },
      opening_cents: debt.opening,
      amount_cents: debt.amount,
      paid_cents: this.paidOn(debt),
      open_cents: this.owedOn(debt),
      as_of: debt.asOf,
      due_on: debt.dueOn,
      state,
      days_late:
        state === "late" && debt.dueOn ? lateDays(debt.dueOn, today) : 0,
      note: debt.note,
      recorded_at: debt.recordedAt,
      recorded_by: debt.by,
      voided: debt.voided,
      lines: debt.lines,
    }
  }

  private add(
    body: FakeOldDebtBody,
    who: { customerId: string; by: UserRef; today: string }
  ): StoredOldDebt {
    const debt: StoredOldDebt = {
      id: this.store.nextId("old-debt"),
      key: body.idempotency_key,
      ...askedCard(body, who.customerId),
      recordedAt: `${who.today}T15:00:00Z`,
      by: who.by,
      voided: null,
    }
    this.debts.push(debt)
    return debt
  }

  // --- POST /customers/{id}/old-debts (old_debts.rs record_old_debt)

  private record(call: SalesCall): Response {
    const denied = needsCancel(call)
    if (denied) return denied
    const body = oldDebtBody.parse(call.body)
    const wrong = oldDebtProblem(body)
    if (wrong) return problem(422, wrong)
    const customerId = call.params.id ?? ""
    const replayed = this.replay(call, body, customerId)
    if (replayed) return replayed
    const wrongDay = oldDebtDayProblem(body, call.today)
    if (wrongDay) return problem(422, wrongDay)
    const refused = this.refusal(call, body, customerId)
    if (refused) return refused
    const by = callerOf(call)
    const debt = this.add(body, { customerId, by, today: call.today })
    return HttpResponse.json(this.view(debt, call.today), { status: 201 })
  }

  /** The key's debt, when the caller sees it: the request that made it → 200, another → 409. */
  private replay(
    call: SalesCall,
    body: FakeOldDebtBody,
    customerId: string
  ): Response | null {
    const key = body.idempotency_key
    const used = this.debts.find((debt) => debt.key === key)
    if (!used || !this.store.canAccess(call.me.user_id, used.storeId))
      return null
    const same = sameFacts(
      cardFacts(used),
      cardFacts(askedCard(body, customerId))
    )
    const ignored =
      this.store.ignoresOtherRequests && used.customerId === customerId
    if (!same && !ignored) return keyMade(key, "old debt", used.id)
    return HttpResponse.json(this.view(used, call.today), { status: 200 })
  }

  private refusal(
    call: SalesCall,
    body: FakeOldDebtBody,
    customerId: string
  ): Response | null {
    const customer = this.customers.find(customerId)
    if (!customer) return problem(404, `customer ${customerId} not found`)
    if (!this.store.canAccess(call.me.user_id, body.store_id))
      return problem(404, `store ${body.store_id} not found`)
    if (customer.archived)
      return problem(
        409,
        `customer ${customerId} is archived; unarchive them to record what they owe`
      )
    if (this.debts.some((debt) => debt.key === body.idempotency_key))
      return keyReused(body.idempotency_key)
    const standing = this.debts.some(
      (debt) =>
        debt.customerId === customerId &&
        debt.storeId === body.store_id &&
        !debt.voided
    )
    return standing
      ? problem(
          409,
          `customer ${customerId} already has an old debt in this store; void it to record another`
        )
      : null
  }

  // --- POST /customers/{id}/old-debts/{old_debt_id}/void

  private void(call: SalesCall): Response {
    const denied = needsCancel(call)
    if (denied) return denied
    const reason = voidBody.parse(call.body).reason?.trim() || null
    const badReason = reason && textProblem("reason", reason, 500)
    if (badReason) return problem(422, badReason)
    const id = call.params.debt ?? ""
    const debt = this.debts.find(
      (each) => each.id === id && each.customerId === call.params.id
    )
    if (!debt || !this.store.canAccess(call.me.user_id, debt.storeId))
      return problem(404, `old debt ${id} not found`)
    if (debt.voided) return problem(409, `old debt ${id} is already voided`)
    const settled = this.paidOn(debt)
    if (settled > 0)
      return problem(
        409,
        `old debt ${id} can't be voided: payments already settled ${settled} cents of it`
      )
    debt.voided = {
      voided_at: `${call.today}T16:00:00Z`,
      voided_by: callerOf(call),
      reason,
    }
    return HttpResponse.json(this.view(debt, call.today))
  }
}

type StoredCard = Pick<
  StoredOldDebt,
  | "customerId"
  | "storeId"
  | "opening"
  | "amount"
  | "asOf"
  | "dueOn"
  | "note"
  | "lines"
>

/** The card a request asks to record, as it is stored. */
function askedCard(body: FakeOldDebtBody, customerId: string): StoredCard {
  return {
    customerId,
    storeId: body.store_id,
    opening: body.opening_cents,
    amount: body.amount_cents,
    asOf: body.as_of,
    dueOn: body.due_on ?? null,
    note: body.note?.trim() || null,
    lines: body.lines.map((line) => ({
      kind: line.kind === "payment" ? "payment" : "purchase",
      amount_cents: line.amount_cents,
      happened_on: line.happened_on ?? null,
      description: line.description?.trim() || null,
    })),
  }
}

function cardFacts(card: StoredCard): unknown[] {
  return [
    card.customerId,
    card.storeId,
    card.opening,
    card.amount,
    card.asOf,
    card.dueOn,
    card.note,
    card.lines.map((line) => [
      line.kind,
      line.amount_cents,
      line.happened_on ?? null,
      line.description ?? null,
    ]),
  ]
}
