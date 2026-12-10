import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  noteOf,
  parseUnitCode,
  parseUnitCodes,
  shownCost,
  textProblem,
} from "@/testing/fake-inventory-rules"
import {
  whyUnavailable,
  type InventoryStore,
  type StoredUnit,
} from "@/testing/fake-inventory-store"
import {
  needsCreate,
  needsReader,
  type SalesCall,
  type SalesCustomerRoutes,
  type SalesOn,
} from "@/testing/fake-sales-customers"
import {
  discountCents,
  discountOf,
  paymentsProblem,
  refundsProblem,
  type FakeDiscount,
  type MoneyRow,
} from "@/testing/fake-sales-rules"
import type {
  PaymentMethodView,
  PaymentView,
  Sale,
  SaleSummary,
  UnitForSale,
  UserRef,
} from "@/types/api"

// Sales of FakeSalesApi, in the API's check order with its exact details
// (apps/api sales `app/selling.rs`, `cancel.rs`, `scan.rs`, `sale_read.rs`;
// inventory `app/selling.rs`; migrations 0021–0022).

const rowSchema = z.strictObject({
  method: z.string(),
  amount_cents: z.number(),
})
const createBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  unit_codes: z.array(z.string()),
  customer_id: z.string().nullable().optional(),
  discount: z
    .union([
      z.strictObject({ cents: z.number() }),
      z.strictObject({ percent: z.number() }),
    ])
    .nullable()
    .optional(),
  payments: z.array(rowSchema),
  note: z.string().nullable().optional(),
})
const cancelBody = z.strictObject({
  refunds: z.array(rowSchema),
  reason: z.string().nullable().optional(),
})

type StoredLine = { code: string; priceCents: number; returned: boolean }

export type StoredSale = {
  id: string
  key: string
  storeId: string
  status: "completed" | "cancelled"
  soldAt: string
  seller: UserRef
  customerId: string | null
  note: string | null
  lines: StoredLine[]
  subtotal: number
  discount: number
  total: number
  payments: MoneyRow[]
  cancellation: {
    by: UserRef
    at: string
    reason: string | null
    refunds: MoneyRow[]
  } | null
}

/** A sale to seed: units in stock in `store` sold at the store's price. */
export type SaleFixture = {
  id?: string
  store: string
  codes: readonly string[]
  payments?: MoneyRow[]
  customerId?: string | null
  discountCents?: number
  by?: UserRef
}

const SELL = { action: "sold" }

/** A sale's request once its input passed the domain's checks. */
type CheckedSale = Omit<z.infer<typeof createBody>, "discount" | "note"> & {
  discount: FakeDiscount
  note: string | null
}

const PAYMENT_VIEWS: readonly PaymentMethodView[] = [
  "cash",
  "pix",
  "debit_card",
  "credit_card",
  "fiado",
]

export class SalesSaleRoutes {
  readonly sales: StoredSale[] = []
  pageSize = 30
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes
  private minutes = 0

  constructor(store: InventoryStore, customers: SalesCustomerRoutes) {
    this.store = store
    this.customers = customers
  }

  handlers(on: SalesOn): HttpHandler[] {
    return [
      on("get", "/sales/units/:code", "unitForSale", (c) => this.unit(c)),
      on("post", "/sales", "createSale", (c) => this.create(c)),
      on("get", "/sales", "sales", (c) => this.list(c)),
      on("get", "/sales/:id", "sale", (c) => this.show(c)),
      on("post", "/sales/:id/cancel", "cancelSale", (c) => this.cancel(c)),
    ]
  }

  seed(fixture: SaleFixture, today: string): void {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store)
      throw new Error(`FakeInventoryApi has no store "${fixture.store}"`)
    const units = fixture.codes.map((code) => this.store.unitByCode(code))
    const prices = units.map((u) =>
      this.store.effectivePrice(store.id, u.variantId)
    )
    const subtotal = prices.reduce((sum, p) => sum + p, 0)
    const discount = fixture.discountCents ?? 0
    const total = subtotal - discount
    this.record(
      {
        id: fixture.id,
        key: this.store.nextId("seed-sale-key"),
        storeId: store.id,
        customerId: fixture.customerId ?? null,
        note: null,
        subtotal,
        discount,
        payments:
          fixture.payments ??
          (total > 0 ? [{ method: "pix", amount_cents: total }] : []),
      },
      units,
      fixture.by ?? { id: "seeder", display_name: "Outra vendedora" },
      today
    )
  }

  // --- unit lookup (scan.rs): permission, query, code, store, unit

  private unit(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const storeId = call.query.get("store_id")
    if (storeId === null)
      return problem(
        422,
        "query: Failed to deserialize query string: missing field `store_id`"
      )
    const parsed = parseUnitCode(decodeURIComponent(call.params.code ?? ""))
    if (!parsed.ok) return problem(422, parsed.detail)
    if (!this.store.canAccess(call.me.user_id, storeId))
      return problem(404, `store ${storeId} not found`)
    const unit = this.store.units.find((u) => u.code === parsed.code)
    if (!unit || !this.store.unitVisible(call.me.user_id, unit))
      return problem(404, `unit ${parsed.code} not found`)
    return HttpResponse.json(this.unitForSale(call, unit, storeId))
  }

  private unitForSale(
    call: SalesCall,
    unit: StoredUnit,
    storeId: string
  ): UnitForSale {
    const line = this.store.unitLine(unit)
    const refusal = this.refusal(unit, storeId, call.today)
    return {
      code: unit.code,
      variant: line.variant,
      photo_url: null,
      lot: line.lot,
      price_cents: this.store.effectivePrice(storeId, unit.variantId),
      cost_cents: shownCost(call.me, unit.costCents),
      sellable: refusal === null,
      refusal,
    }
  }

  /** Status and store first (a write-off's words), then expiry on the sale's day. */
  private refusal(
    unit: StoredUnit,
    storeId: string,
    today: string
  ): string | null {
    const why = whyUnavailable(unit, storeId)
    if (why) return why
    const expiresOn = this.store.lot(unit.lotId).expires_on
    return expiresOn != null && expiresOn < today
      ? `expired on ${expiresOn}`
      : null
  }

  // --- making a sale (selling.rs)

  private create(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const input = createBody.parse(call.body)
    const discount = discountOf(input.discount)
    if ("problem" in discount) return problem(422, discount.problem)
    const codes = parseUnitCodes(input.unit_codes)
    if (typeof codes === "string") return problem(422, codes)
    const rows = paymentsProblem(input.payments)
    if (rows) return problem(422, rows)
    const note = noteOf(input.note)
    if (typeof note === "object" && note !== null)
      return problem(422, note.problem)
    const replayed = this.replay(call, input.idempotency_key)
    if (replayed) return replayed
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    const units = this.store.lockUnits(call.me.user_id, codes, {
      storeId: input.store_id,
      ...SELL,
    })
    if (units instanceof Response) return units
    return this.sell(call, { ...input, discount, note }, units)
  }

  private replay(call: SalesCall, key: string): Response | null {
    const used = this.sales.find((s) => s.key === key)
    if (!used || !this.store.canAccess(call.me.user_id, used.storeId))
      return null
    return HttpResponse.json(this.view(used, call), { status: 200 })
  }

  private sell(
    call: SalesCall,
    input: CheckedSale,
    units: StoredUnit[]
  ): Response {
    const customerId = input.customer_id ?? null
    const customer = this.customers.find(customerId)
    if (customerId !== null && !customer)
      return problem(404, `customer ${customerId} not found`)
    const inCodeOrder = units.toSorted((a, b) => a.code.localeCompare(b.code))
    const subtotal = inCodeOrder.reduce(
      (sum, u) => sum + this.store.effectivePrice(input.store_id, u.variantId),
      0
    )
    const discount = discountCents(input.discount, subtotal)
    if (discount > subtotal)
      return problem(
        422,
        `discount of ${discount} cents is more than the subtotal of ${subtotal} cents`
      )
    const paid = input.payments.reduce((sum, row) => sum + row.amount_cents, 0)
    if (paid !== subtotal - discount)
      return problem(
        422,
        `payments add up to ${paid} cents but the total is ${subtotal - discount} cents`
      )
    if (this.sales.some((s) => s.key === input.idempotency_key))
      return problem(
        409,
        `idempotency key ${input.idempotency_key} was already used by another request`
      )
    if (customer?.archived)
      return problem(
        409,
        `customer ${customer.id} is archived; unarchive them to sell to them`
      )
    const refused = inCodeOrder.find(
      (u) => this.refusal(u, input.store_id, call.today) !== null
    )
    if (refused)
      return problem(
        409,
        `unit ${refused.code} can't be sold: ${this.refusal(refused, input.store_id, call.today) ?? ""}`
      )
    const sale = this.record(
      {
        key: input.idempotency_key,
        storeId: input.store_id,
        customerId,
        note: input.note,
        subtotal,
        discount,
        payments: input.payments,
      },
      inCodeOrder,
      { id: call.me.user_id, display_name: call.me.display_name },
      call.today
    )
    return HttpResponse.json(this.view(sale, call), { status: 201 })
  }

  private record(
    header: Pick<
      StoredSale,
      | "key"
      | "storeId"
      | "customerId"
      | "note"
      | "subtotal"
      | "discount"
      | "payments"
    > & { id?: string },
    units: StoredUnit[],
    by: UserRef,
    today: string
  ): StoredSale {
    this.minutes += 1
    const soldAt = new Date(
      Date.parse(`${today}T12:00:00Z`) + this.minutes * 60_000
    ).toISOString()
    const id = header.id ?? this.store.nextId("sale")
    const sale: StoredSale = {
      ...header,
      id,
      status: "completed",
      soldAt,
      seller: by,
      total: header.subtotal - header.discount,
      lines: units
        .toSorted((a, b) => a.code.localeCompare(b.code))
        .map((u) => ({
          code: u.code,
          priceCents: this.store.effectivePrice(header.storeId, u.variantId),
          returned: false,
        })),
      cancellation: null,
    }
    for (const unit of units) {
      unit.status = "sold"
      this.store.record(unit, {
        kind: "sold",
        at: soldAt,
        by,
        from_store: this.store.storeRef(unit.storeId),
        to_store: null,
        reference: { kind: "sale", id },
        note: header.note,
      })
    }
    this.sales.push(sale)
    return sale
  }

  // --- reading (sale_read.rs)

  private visibleSale(call: SalesCall): StoredSale | Response {
    const id = call.params.id ?? ""
    const sale = this.sales.find((s) => s.id === id)
    if (!sale || !this.store.canAccess(call.me.user_id, sale.storeId))
      return problem(404, `sale ${id} not found`)
    return sale
  }

  private show(call: SalesCall): Response {
    const denied = needsReader(call)
    if (denied) return denied
    const sale = this.visibleSale(call)
    if (sale instanceof Response) return sale
    return HttpResponse.json(this.view(sale, call))
  }

  private list(call: SalesCall): Response {
    const denied = needsReader(call)
    if (denied) return denied
    const storeId = call.query.get("store_id")
    const customerId = call.query.get("customer_id")
    const status = call.query.get("status")
    const items = this.sales
      .filter((s) => this.store.canAccess(call.me.user_id, s.storeId))
      .filter((s) => storeId === null || s.storeId === storeId)
      .filter((s) => customerId === null || s.customerId === customerId)
      .filter((s) => status === null || s.status === status)
      .toSorted(
        (a, b) => b.soldAt.localeCompare(a.soldAt) || b.id.localeCompare(a.id)
      )
    const offset = Number(call.query.get("cursor") ?? "0")
    const page = items.slice(offset, offset + this.pageSize)
    const next =
      offset + this.pageSize < items.length
        ? String(offset + this.pageSize)
        : null
    return HttpResponse.json({
      items: page.map((s) => this.summary(s)),
      next_cursor: next,
    })
  }

  private summary(sale: StoredSale): SaleSummary {
    const customer = this.customers.find(sale.customerId)
    return {
      id: sale.id,
      store: this.store.storeRef(sale.storeId) ?? {
        id: sale.storeId,
        name: "?",
      },
      status: sale.status,
      sold_at: sale.soldAt,
      seller: sale.seller,
      customer: customer ? { id: customer.id, name: customer.name } : null,
      unit_count: sale.lines.length,
      total_cents: sale.total,
    }
  }

  private view(sale: StoredSale, call: SalesCall): Sale {
    const cost = sale.lines.reduce(
      (sum, line) => sum + this.store.unitByCode(line.code).costCents,
      0
    )
    return {
      ...this.summary(sale),
      note: sale.note,
      lines: sale.lines.map((line) => {
        const unit = this.store.unitByCode(line.code)
        const { variant, lot } = this.store.unitLine(unit)
        return {
          code: line.code,
          variant,
          lot,
          unit_price_cents: line.priceCents,
          unit_cost_cents: shownCost(call.me, unit.costCents),
          returned: line.returned,
        }
      }),
      subtotal_cents: sale.subtotal,
      discount_cents: sale.discount,
      total_cents: sale.total,
      payments: sale.payments.map(asPayment),
      cost_cents: shownCost(call.me, cost),
      profit_cents: call.me.permissions.includes("costs.view")
        ? sale.total - cost
        : null,
      cancellation: sale.cancellation && {
        ...sale.cancellation,
        refunds: sale.cancellation.refunds.map(asPayment),
      },
    }
  }

  // --- cancelling (cancel.rs): refunds, reason, the UPDATE, the sums, the units

  private cancel(call: SalesCall): Response {
    if (!call.me.permissions.includes("sales.cancel"))
      return problem(403, "missing permission sales.cancel")
    const input = cancelBody.parse(call.body)
    const rows = refundsProblem(input.refunds)
    if (rows) return problem(422, rows)
    const reason = input.reason?.trim() ? input.reason : null
    const invalid = reason === null ? null : textProblem("reason", reason, 500)
    if (invalid) return problem(422, invalid)
    const sale = this.visibleSale(call)
    if (sale instanceof Response) return sale
    if (sale.status === "cancelled")
      return problem(409, `sale ${sale.id} is already cancelled`)
    const received = sale.payments
      .filter((p) => p.method !== "fiado")
      .reduce((sum, p) => sum + p.amount_cents, 0)
    const refunded = input.refunds.reduce((sum, r) => sum + r.amount_cents, 0)
    if (refunded !== received)
      return problem(
        422,
        `refunds add up to ${refunded} cents but ${received} cents were received`
      )
    const store = this.store.stores.find((s) => s.id === sale.storeId)
    if (store?.archived)
      return problem(
        409,
        `store ${sale.storeId} is archived; unarchive it before adding stock`
      )
    return this.giveBack(call, sale, input.refunds, reason?.trim() ?? null)
  }

  private giveBack(
    call: SalesCall,
    sale: StoredSale,
    refunds: MoneyRow[],
    reason: string | null
  ): Response {
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    const at = `${call.today}T20:00:00Z`
    for (const line of sale.lines) {
      const unit = this.store.unitByCode(line.code)
      unit.status = "in_stock"
      line.returned = true
      this.store.record(unit, {
        kind: "returned",
        at,
        by,
        from_store: this.store.storeRef(unit.storeId),
        to_store: this.store.storeRef(unit.storeId),
        reference: { kind: "sale", id: sale.id },
        note: reason,
      })
    }
    sale.status = "cancelled"
    sale.cancellation = { by, at, reason, refunds }
    return HttpResponse.json(this.view(sale, call))
  }
}

/** A stored row as the API returns it (rows were checked on the way in). */
function asPayment(row: MoneyRow): PaymentView {
  const method = PAYMENT_VIEWS.find((view) => view === row.method)
  if (!method)
    throw new Error(`FakeSalesApi stored an unknown method ${row.method}`)
  return { method, amount_cents: row.amount_cents }
}
