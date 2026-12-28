import { HttpResponse, type HttpHandler } from "msw"

import { problem } from "@/testing/fake-http"
import { noteOf } from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import {
  needsCreate,
  needsReader,
  type SalesCall,
  type SalesCustomerRoutes,
  type SalesOn,
} from "@/testing/fake-sales-customers"
import { dateFormProblem, dateRangeProblem } from "@/testing/fake-sales-dates"
import {
  lateDays,
  paymentFacts,
  planOf,
  RECEIVED_METHODS,
  receiveBody,
} from "@/testing/fake-sales-fiado-rules"
import { lateFigures, latePage, type OwedDebt } from "@/testing/fake-sales-late"
import { SalesOldDebtBook } from "@/testing/fake-sales-old-debts"
import { cardInstallmentsProblem } from "@/testing/fake-sales-rules"
import type { StoredSale } from "@/testing/fake-sales-views"
import { keyMade, keyReused, sameFacts } from "@/testing/fake-used-key"
import type {
  CustomerAccount,
  FiadoSummary,
  FiadoView,
  InstallmentState,
  InstallmentView,
  PaymentMethodView,
  ReceivedPayment,
  UserRef,
} from "@/types/api"

// Fiado of FakeSalesApi (apps/api sales `app/receiving.rs`, `accounts.rs`,
// `fiado_read.rs`, migrations 0024, 0033): a fiado row's installments, what
// customers pay (settling their old debts, `fake-sales-old-debts.ts`, then
// their open installments of the stores the receiver reaches, oldest due
// date first, then the older sale, then the number, partly when short), the
// account and the late list, with the API's exact details and check order. "Today" is `FakeInventoryApi.onDay`'s.

type StoredInstallment = {
  saleId: string
  storeId: string
  customerId: string
  number: number
  dueOn: string
  amount: number
  voided: boolean
}

type StoredPayment = {
  id: string
  key: string
  customerId: string
  storeId: string
  method: PaymentMethodView
  amount: number
  cardInstallments: number | null
  note: string | null
  /** When it was recorded. */
  receivedAt: string
  /** The day it was received. */
  receivedOn: string
  by: UserRef
}

type StoredAllocation = {
  paymentId: string
  saleId: string
  number: number
  amount: number
}

/** A payment someone already received (see `FakeSalesApi.withCustomerPayment`). */
export type CustomerPaymentFixture = {
  customerId: string
  store: string
  amountCents: number
  method?: PaymentMethodView
  cardInstallments?: number | null
  /** The day it was received, when typed in today. */
  receivedOn?: string
  by?: UserRef
}

type Receipt = Omit<StoredPayment, "id" | "receivedAt" | "by">

export class SalesFiadoBook {
  readonly installments: StoredInstallment[] = []
  readonly payments: StoredPayment[] = []
  readonly allocations: StoredAllocation[] = []
  readonly oldDebts: SalesOldDebtBook
  latePageSize = 30
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes
  private readonly sales: () => readonly StoredSale[]
  private minutes = 0

  constructor(
    store: InventoryStore,
    customers: SalesCustomerRoutes,
    sales: () => readonly StoredSale[]
  ) {
    this.store = store
    this.customers = customers
    this.sales = sales
    this.oldDebts = new SalesOldDebtBook(store, customers)
  }

  handlers(on: SalesOn): HttpHandler[] {
    return [
      on("get", "/customers/:id/account", "customerAccount", (c) =>
        this.account(c)
      ),
      on("post", "/customers/:id/payments", "receivePayment", (c) =>
        this.receive(c)
      ),
      on("get", "/receivables/late", "lateReceivables", (c) => this.late(c)),
      ...this.oldDebts.handlers(on),
    ]
  }

  /** The database's fiado trigger: a sale's fiado row becomes installments. */
  plan(sale: StoredSale): void {
    const row = sale.payments.find((p) => p.method === "fiado")
    if (!row?.installments || sale.customerId === null) return
    const { count, first_due_on } = row.installments
    for (const planned of planOf(row.amount_cents, count, first_due_on))
      this.installments.push({
        saleId: sale.id,
        storeId: sale.storeId,
        customerId: sale.customerId,
        number: planned.number,
        dueOn: planned.dueOn,
        amount: planned.amount,
        voided: false,
      })
  }

  /** Cancelling voids every installment of the sale, paid ones too. */
  voidSale(saleId: string): void {
    for (const each of this.ofSale(saleId)) each.voided = true
  }

  /** What customer payments settled of the sale's installments. */
  receivedFor(saleId: string): number {
    return this.ofSale(saleId).reduce((sum, i) => sum + this.paidOn(i), 0)
  }

  saleView(sale: StoredSale, today: string): FiadoView | null {
    const row = sale.payments.find((p) => p.method === "fiado")
    if (!row) return null
    const rows = this.ofSale(sale.id)
    return {
      amount_cents: row.amount_cents,
      paid_cents: rows.reduce((sum, i) => sum + this.paidOn(i), 0),
      open_cents: rows.reduce((sum, i) => sum + this.owedOn(i), 0),
      installments: rows.map((i) => this.view(i, today)),
    }
  }

  summary(sale: StoredSale): FiadoSummary | null {
    const row = sale.payments.find((p) => p.method === "fiado")
    if (!row?.installments) return null
    return {
      amount_cents: row.amount_cents,
      paid_cents: this.receivedFor(sale.id),
      installment_count: row.installments.count,
    }
  }

  /** A payment received by someone else (every store's installments). */
  seedPayment(fixture: CustomerPaymentFixture, today: string): void {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store) throw new Error(`FakeSalesApi has no store "${fixture.store}"`)
    const receipt: Receipt = {
      key: this.store.nextId("seed-payment-key"),
      customerId: fixture.customerId,
      storeId: store.id,
      method: fixture.method ?? "cash",
      amount: fixture.amountCents,
      cardInstallments: fixture.cardInstallments ?? null,
      receivedOn: fixture.receivedOn ?? today,
      note: null,
    }
    const by = fixture.by ?? { id: "seeder", display_name: "Outra vendedora" }
    const settled = this.settle(receipt, by, today, () => true)
    if (settled instanceof Response)
      throw new Error(`FakeSalesApi can't seed that payment: more than owed`)
  }

  // --- installments

  private ofSale(saleId: string): StoredInstallment[] {
    return this.installments
      .filter((i) => i.saleId === saleId)
      .toSorted((a, b) => a.number - b.number)
  }

  private paidOn(i: StoredInstallment): number {
    return this.allocations
      .filter((a) => a.saleId === i.saleId && a.number === i.number)
      .reduce((sum, a) => sum + a.amount, 0)
  }

  private owedOn(i: StoredInstallment): number {
    return i.voided ? 0 : Math.max(0, i.amount - this.paidOn(i))
  }

  private stateOf(i: StoredInstallment, today: string): InstallmentState {
    if (i.voided) return "voided"
    if (this.paidOn(i) >= i.amount) return "paid"
    return i.dueOn < today ? "late" : "open"
  }

  private view(i: StoredInstallment, today: string): InstallmentView {
    const state = this.stateOf(i, today)
    return {
      number: i.number,
      due_on: i.dueOn,
      amount_cents: i.amount,
      paid_cents: this.paidOn(i),
      state,
      days_late: state === "late" ? lateDays(i.dueOn, today) : 0,
    }
  }

  private soldOn(saleId: string): string {
    return this.sales().find((s) => s.id === saleId)?.soldOn ?? ""
  }

  private soldAt(saleId: string): string {
    return this.sales().find((s) => s.id === saleId)?.soldAt ?? ""
  }

  /** `DueOrder`: due date, then the older sale (sold_at, id), then the number. */
  private inDueOrder(rows: readonly StoredInstallment[]): StoredInstallment[] {
    const key = (i: StoredInstallment) =>
      [i.dueOn, this.soldAt(i.saleId), i.saleId] as const
    return rows.toSorted((a, b) => {
      const [ka, kb] = [key(a), key(b)]
      for (const at of [0, 1, 2] as const)
        if (ka[at] !== kb[at]) return ka[at] < kb[at] ? -1 : 1
      return a.number - b.number
    })
  }

  private visibleOf(customerId: string, userId: string) {
    return this.inDueOrder(
      this.installments.filter(
        (i) =>
          i.customerId === customerId && this.store.canAccess(userId, i.storeId)
      )
    )
  }

  // --- GET /customers/{id}/account (accounts.rs)

  private account(call: SalesCall): Response {
    const denied = needsReader(call)
    if (denied) return denied
    const id = call.params.id ?? ""
    const customer = this.customers.find(id)
    if (!customer) return problem(404, `customer ${id} not found`)
    const rows = this.visibleOf(id, call.me.user_id)
    const reaches = (storeId: string) =>
      this.store.canAccess(call.me.user_id, storeId)
    const owing = this.owing(reaches).filter((debt) => debt.customerId === id)
    const { balance_cents, late_cents } = lateFigures(owing, call.today)
    const account: CustomerAccount = {
      customer,
      balance_cents,
      late_cents,
      old_debts: this.oldDebts.viewsOf(id, reaches, call.today),
      installments: rows.map((i) => ({
        sale_id: i.saleId,
        store: this.storeRef(i.storeId),
        sold_at: this.soldAt(i.saleId),
        sold_on: this.soldOn(i.saleId),
        installment_count: this.ofSale(i.saleId).length,
        installment: this.view(i, call.today),
      })),
      payments: this.payments
        .filter((p) => p.customerId === id)
        .filter((p) => this.store.canAccess(call.me.user_id, p.storeId))
        .toSorted(
          (a, b) =>
            b.receivedOn.localeCompare(a.receivedOn) ||
            b.receivedAt.localeCompare(a.receivedAt) ||
            (b.id < a.id ? -1 : 1)
        )
        .map((p) => this.paymentView(p, call.me.user_id)),
    }
    return HttpResponse.json(account)
  }

  private storeRef(storeId: string) {
    return this.store.storeRef(storeId) ?? { id: storeId, name: "?" }
  }

  /** Allocations of installments in stores the reader reaches, in due order. */
  private paymentView(p: StoredPayment, userId: string): ReceivedPayment {
    const settled = this.allocations.filter((a) => a.paymentId === p.id)
    const installments = this.inDueOrder(
      this.installments.filter((i) =>
        settled.some((a) => a.saleId === i.saleId && a.number === i.number)
      )
    ).filter((i) => this.store.canAccess(userId, i.storeId))
    return {
      id: p.id,
      customer_id: p.customerId,
      store: this.storeRef(p.storeId),
      method: p.method,
      amount_cents: p.amount,
      card_installments: p.cardInstallments,
      note: p.note,
      received_at: p.receivedAt,
      received_on: p.receivedOn,
      received_by: p.by,
      allocations: installments.map((i) => ({
        sale_id: i.saleId,
        number: i.number,
        due_on: i.dueOn,
        amount_cents:
          settled.find((a) => a.saleId === i.saleId && a.number === i.number)
            ?.amount ?? 0,
      })),
      old_debt_allocations: this.oldDebts.settledBy(p.id, (storeId) =>
        this.store.canAccess(userId, storeId)
      ),
    }
  }

  // --- POST /customers/{id}/payments (receiving.rs)

  private receive(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const input = receiveBody.parse(call.body)
    const method = RECEIVED_METHODS.find((m) => m === input.method)
    if (!method)
      return problem(
        422,
        `method ${JSON.stringify(input.method)} is unknown, expected cash, pix, debit_card or credit_card`
      )
    if (input.amount_cents <= 0)
      return problem(422, `amount_cents must be > 0, got ${input.amount_cents}`)
    const card = cardInstallmentsProblem("", input)
    if (card) return problem(422, card)
    const note = noteOf(input.note)
    if (typeof note === "object" && note !== null)
      return problem(422, note.problem)
    const notADay = dateFormProblem("received_on", input.received_on)
    if (notADay) return problem(422, notADay)
    const id = call.params.id ?? ""
    const receipt = {
      key: input.idempotency_key,
      customerId: id,
      storeId: input.store_id,
      method,
      amount: input.amount_cents,
      cardInstallments: input.card_installments ?? null,
      note,
    }
    const replayed = this.replay(call, receipt, input.received_on ?? null)
    if (replayed) return replayed
    const receivedOn = input.received_on ?? call.today
    const wrongDay = dateRangeProblem("received_on", receivedOn, call.today)
    if (wrongDay) return problem(422, wrongDay)
    if (!this.customers.find(id))
      return problem(404, `customer ${id} not found`)
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    if (this.payments.some((p) => p.key === input.idempotency_key))
      return keyReused(input.idempotency_key)
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    const settled = this.settle(
      { ...receipt, receivedOn },
      by,
      call.today,
      (storeId) => this.store.canAccess(call.me.user_id, storeId)
    )
    if (settled instanceof Response) return settled
    const view = this.paymentView(settled, call.me.user_id)
    return HttpResponse.json(view, { status: 201 })
  }

  /**
   * The key's payment, when the caller sees it: the request that made it →
   * 200, another → 409. Its day may be said now and not then.
   */
  private replay(
    call: SalesCall,
    asked: Omit<Receipt, "receivedOn">,
    askedDay: string | null
  ): Response | null {
    const used = this.payments.find((p) => p.key === asked.key)
    if (!used || !this.store.canAccess(call.me.user_id, used.storeId))
      return null
    const same = sameFacts(
      [...paymentFacts(used), used.receivedOn],
      [...paymentFacts(asked), askedDay ?? used.receivedAt.slice(0, 10)]
    )
    const ignored =
      this.store.ignoresOtherRequests && used.customerId === asked.customerId
    if (!same && !ignored) return keyMade(asked.key, "payment", used.id)
    return HttpResponse.json(this.paymentView(used, call.me.user_id), {
      status: 200,
    })
  }

  /** The payment trigger: old debts, then oldest due first, of what existed by its day; refuses more than owed. */
  private settle(
    receipt: Receipt,
    by: UserRef,
    today: string,
    reaches: (storeId: string) => boolean
  ): StoredPayment | Response {
    const owing = this.inDueOrder(
      this.installments.filter(
        (i) =>
          i.customerId === receipt.customerId &&
          reaches(i.storeId) &&
          this.owedOn(i) > 0
      )
    )
    const open = owing.filter(
      (i) => this.soldOn(i.saleId) <= receipt.receivedOn
    )
    const oldOwing = this.oldDebts.open(receipt.customerId, reaches)
    const oldOpen = oldOwing.filter((debt) => debt.asOf <= receipt.receivedOn)
    const owed =
      open.reduce((sum, i) => sum + this.owedOn(i), 0) +
      oldOpen.reduce((sum, debt) => sum + this.oldDebts.owedOn(debt), 0)
    const later = open.length < owing.length || oldOpen.length < oldOwing.length
    if (receipt.amount > owed && later)
      return problem(
        422,
        `a payment of ${receipt.amount} cents on ${receipt.receivedOn} is more than the ${owed} cents owed of sales made until then`
      )
    if (receipt.amount > owed)
      return problem(
        422,
        `a payment of ${receipt.amount} cents is more than the ${owed} cents the customer owes`
      )
    this.minutes += 1
    const payment: StoredPayment = {
      ...receipt,
      id: this.store.nextId("payment"),
      receivedAt: new Date(
        Date.parse(`${today}T15:00:00Z`) + this.minutes * 60_000
      ).toISOString(),
      by,
    }
    let left = this.oldDebts.settle(payment.id, oldOpen, receipt.amount)
    for (const i of open) {
      const share = Math.min(left, this.owedOn(i))
      if (share === 0) break
      left -= share
      this.allocations.push({
        paymentId: payment.id,
        saleId: i.saleId,
        number: i.number,
        amount: share,
      })
    }
    this.payments.push(payment)
    return payment
  }

  // --- GET /receivables/late (fake-sales-late.ts)

  private late(call: SalesCall): Response {
    const denied = needsReader(call)
    if (denied) return denied
    return latePage(call, {
      debts: this.owing((id) => this.store.canAccess(call.me.user_id, id)),
      customers: this.customers,
      size: this.latePageSize,
    })
  }

  /** Everything still owed in the stores asked for, late or not. */
  owing(reaches: (storeId: string) => boolean): OwedDebt[] {
    const debts = [
      ...this.oldDebts.owing().map((debt) => ({ ...debt, oldDebt: true })),
      ...this.installments.map((i) => ({
        ...i,
        owed: this.owedOn(i),
        oldDebt: false,
      })),
    ]
    return debts.filter((debt) => debt.owed > 0 && reaches(debt.storeId))
  }
}
