import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import {
  needsCreate,
  type SalesCall,
  type SalesOn,
} from "@/testing/fake-sales-customers"
import type { MoneyRow } from "@/testing/fake-sales-rules"
import type {
  CardCharge,
  CardChargeStatusView,
  ChargeCodes,
  PaymentCharge,
} from "@/types/api"

// Card charges of FakeSalesApi (InfinitePay's app), in the API's check
// order with its exact details (apps/api sales `app/charges.rs`,
// `charge_use.rs`, `charge_returns.rs`, `domain/card_charge.rs`,
// `charge_return.rs`; migration 0025). Nothing here approves a charge but
// the approve route: a return only fills its codes.

const createBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  method: z.string(),
  amount_cents: z.number(),
  installments: z.number(),
})
const returnBody = z.strictObject({
  order_ref: z.string(),
  nsu: z.uuid(),
  aut: z.string(),
  card_brand: z.string().nullable().optional(),
})

const PAGE_SIZE = 30
const DAY_MS = 24 * 60 * 60 * 1000
const REF_SYMBOLS = "23456789abcdefghijkmnpqrstuvwxyz"

export type StoredCharge = {
  id: string
  key: string
  orderRef: string
  storeId: string
  method: "debit_card" | "credit_card"
  amountCents: number
  installments: number
  status: CardChargeStatusView
  codes: ChargeCodes | null
  createdAt: string
  saleId: string | null
}

/** A charge someone made before the test starts. */
export type ChargeFixture = {
  id?: string
  store: string
  method?: "debit_card" | "credit_card"
  amountCents: number
  installments?: number
  status?: CardChargeStatusView
  /** The authorization code InfinitePay's app brought back. */
  aut?: string
  /** The sale it paid. */
  saleId?: string
  day?: string
}

/** The domain's `ChargeTerms::parse`: method, then installments, then amount. */
function termsProblem(input: {
  method: string
  amount_cents: number
  installments: number
}): string | null {
  const { method, amount_cents: amount, installments: count } = input
  if (method !== "debit_card" && method !== "credit_card")
    return `method ${JSON.stringify(method)} can't be charged, expected debit_card or credit_card`
  const most = method === "debit_card" ? 1 : 12
  if (!Number.isInteger(count) || count < 1 || count > most)
    return `installments must be 1..${most} for ${method}, got ${count}`
  const least = 100 * count
  if (amount < least)
    return `amount_cents must be >= ${least} (at least 100 per installment, ${count} asked), got ${amount}`
  return null
}

/** `ChargeStatus::change`: why a change is refused, or null. */
function changeRefusal(
  charge: StoredCharge,
  to: CardChargeStatusView
): string | null {
  const from = charge.status
  if (from === "refunded") return "it was already refunded"
  if (from === "approved" && charge.saleId !== null)
    return `it paid sale ${charge.saleId}`
  const toAnswer = to === "approved" || to === "declined"
  if (from === "open" && toAnswer) return null
  if (from === "declined" && to === "approved") return null
  if (from === "approved" && (to === "declined" || to === "refunded"))
    return null
  return "it was never approved"
}

export class SalesChargeBook {
  readonly charges: StoredCharge[] = []
  private readonly store: InventoryStore
  private count = 0

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: SalesOn): HttpHandler[] {
    const decide =
      (to: CardChargeStatusView) =>
      (call: SalesCall): Response =>
        this.decide(call, to)
    return [
      on("post", "/card-charges", "createCardCharge", (c) => this.create(c)),
      on("get", "/card-charges", "cardCharges", (c) => this.list(c)),
      on("get", "/card-charges/:id", "cardCharge", (c) => this.show(c)),
      on(
        "post",
        "/card-charges/:id/approve",
        "approveCardCharge",
        decide("approved")
      ),
      on(
        "post",
        "/card-charges/:id/decline",
        "declineCardCharge",
        decide("declined")
      ),
      on(
        "post",
        "/card-charges/:id/refund",
        "refundCardCharge",
        decide("refunded")
      ),
    ]
  }

  seed(fixture: ChargeFixture, today: string): StoredCharge {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store)
      throw new Error(`FakeInventoryApi has no store "${fixture.store}"`)
    const charge = this.add(
      {
        key: this.store.nextId("seed-charge-key"),
        storeId: store.id,
        method: fixture.method ?? "credit_card",
        amountCents: fixture.amountCents,
        installments: fixture.installments ?? 1,
      },
      fixture.day ?? today,
      fixture.id
    )
    charge.status = fixture.status ?? "approved"
    charge.saleId = fixture.saleId ?? null
    if (fixture.aut) this.bringBack(charge.orderRef, fixture.aut)
    return charge
  }

  /**
   * InfinitePay's app came back in another browser (an iPhone's Safari),
   * which sent the codes: what the public route stores.
   *
   * @example sales.charges.bringBack(charge.orderRef, "QDSLRR")
   */
  bringBack(orderRef: string, aut: string): void {
    const charge = this.charges.find((c) => c.orderRef === orderRef)
    if (!charge || charge.codes) return
    charge.codes = {
      nsu: "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a",
      aut,
      card_brand: "visa",
      returned_at: charge.createdAt,
    }
  }

  /** The last one made, to assert on. */
  latest(): StoredCharge {
    const last = this.charges.at(-1)
    if (!last) throw new Error("FakeSalesApi made no card charge")
    return last
  }

  byId(id: string): StoredCharge {
    const found = this.charges.find((c) => c.id === id)
    if (!found) throw new Error(`FakeSalesApi has no card charge ${id}`)
    return found
  }

  /**
   * `POST /card-charge-returns`, public: the body's shape, the fields, then
   * the codes of that charge, once, within a day. 204 whatever it found.
   */
  receive(body: unknown, today: string): Response {
    const parsed = returnBody.safeParse(body)
    if (!parsed.success)
      return problem(
        422,
        "body: Failed to deserialize the JSON body into the target type"
      )
    const { order_ref: orderRef, aut, nsu } = parsed.data
    const brand = parsed.data.card_brand ?? null
    if (!/^ss-[2-9a-km-np-z]{19}$/.test(orderRef))
      return problem(
        422,
        "order_ref is malformed: expected a reference made by POST /card-charges"
      )
    if (!/^[0-9A-Za-z]{1,20}$/.test(aut))
      return problem(422, "aut is malformed: expected 1..20 letters or digits")
    if (brand !== null && !/^[0-9A-Za-z _-]{1,30}$/.test(brand))
      return problem(
        422,
        "card_brand is malformed: expected 1..30 letters, digits, spaces, hyphens or underscores"
      )
    const charge = this.charges.find((c) => c.orderRef === orderRef)
    const now = this.instant(today)
    const fresh =
      charge && Date.parse(now) < Date.parse(charge.createdAt) + DAY_MS
    if (charge && fresh && charge.codes === null)
      charge.codes = { nsu, aut, card_brand: brand, returned_at: now }
    return new HttpResponse(null, { status: 204 })
  }

  // --- paying a sale (`charge_use.rs`), after its units were locked

  /** Why the rows' charges can't pay a sale of `storeId`, or null. */
  refuseUse(
    call: SalesCall,
    storeId: string,
    rows: readonly MoneyRow[]
  ): Response | null {
    for (const [index, row] of rows.entries()) {
      if (row.charge_id == null) continue
      const charge = this.visible(call, row.charge_id)
      if (!charge) return problem(404, `card charge ${row.charge_id} not found`)
      const why = this.useRefusal(charge, storeId)
      if (why)
        return problem(
          409,
          `card charge ${charge.id} can't pay this sale: ${why}`
        )
      if (
        row.method !== charge.method ||
        row.amount_cents !== charge.amountCents
      )
        return problem(
          422,
          `payments[${index}] is ${row.method} of ${row.amount_cents} cents, but card charge ${charge.id} was ${charge.method} of ${charge.amountCents} cents`
        )
    }
    return null
  }

  private useRefusal(charge: StoredCharge, storeId: string): string | null {
    if (charge.storeId !== storeId) return "it was made in another store"
    if (charge.saleId !== null) return `it already paid sale ${charge.saleId}`
    if (charge.status === "open") return "it wasn't approved yet"
    return charge.status === "approved" ? null : `it was ${charge.status}`
  }

  /** The sale took its rows' charges. */
  pay(saleId: string, rows: readonly MoneyRow[]): void {
    for (const row of rows)
      if (row.charge_id != null) this.byId(row.charge_id).saleId = saleId
  }

  /** The charge a sale's payment was made with, as the sale shows it. */
  paymentCharge(row: MoneyRow): PaymentCharge | null {
    if (row.charge_id == null) return null
    const charge = this.byId(row.charge_id)
    return {
      id: charge.id,
      installments: charge.installments,
      nsu: charge.codes?.nsu ?? null,
      aut: charge.codes?.aut ?? null,
      card_brand: charge.codes?.card_brand ?? null,
    }
  }

  // --- the routes (`charges.rs`)

  private create(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const input = createBody.parse(call.body)
    const invalid = termsProblem(input)
    if (invalid) return problem(422, invalid)
    const used = this.charges.find((c) => c.key === input.idempotency_key)
    if (used) return this.replay(call, used, input)
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    const charge = this.add(
      {
        key: input.idempotency_key,
        storeId: input.store_id,
        method: input.method === "debit_card" ? "debit_card" : "credit_card",
        amountCents: input.amount_cents,
        installments: input.installments,
      },
      call.today
    )
    return HttpResponse.json(view(charge), { status: 201 })
  }

  /** The key again: its charge as it is now, if the request is the same. */
  private replay(
    call: SalesCall,
    used: StoredCharge,
    input: z.infer<typeof createBody>
  ): Response {
    const same =
      this.store.canAccess(call.me.user_id, used.storeId) &&
      used.storeId === input.store_id &&
      used.method === input.method &&
      used.amountCents === input.amount_cents &&
      used.installments === input.installments
    return same
      ? HttpResponse.json(view(used), { status: 200 })
      : problem(
          409,
          `idempotency key ${input.idempotency_key} was already used by another request`
        )
  }

  private show(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const id = call.params.id ?? ""
    const charge = this.visible(call, id)
    if (!charge) return problem(404, `card charge ${id} not found`)
    return HttpResponse.json(view(charge))
  }

  private decide(call: SalesCall, to: CardChargeStatusView): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const id = call.params.id ?? ""
    const charge = this.visible(call, id)
    if (!charge) return problem(404, `card charge ${id} not found`)
    if (charge.status !== to) {
      const why = changeRefusal(charge, to)
      if (why) return problem(409, `card charge ${id} can't be ${to}: ${why}`)
      charge.status = to
    }
    return HttpResponse.json(view(charge))
  }

  private list(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const storeId = call.query.get("store_id")
    const unused = call.query.get("unused")
    if (storeId === null || unused === null)
      return problem(422, "query: Failed to deserialize query string")
    if (unused !== "true")
      return problem(
        422,
        `unused must be true: only charges that paid no sale are listed, got ${unused}`
      )
    const items = this.charges
      .filter((c) => c.storeId === storeId && c.saleId === null)
      .filter((c) => this.store.canAccess(call.me.user_id, c.storeId))
      .filter((c) => c.status === "open" || c.status === "approved")
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    const offset = Number(call.query.get("cursor") ?? "0")
    const next = offset + PAGE_SIZE
    return HttpResponse.json({
      items: items.slice(offset, next).map(view),
      next_cursor: next < items.length ? String(next) : null,
    })
  }

  private visible(call: SalesCall, id: string): StoredCharge | null {
    const charge = this.charges.find((c) => c.id === id)
    if (!charge || !this.store.canAccess(call.me.user_id, charge.storeId))
      return null
    return charge
  }

  private add(
    terms: Pick<
      StoredCharge,
      "key" | "storeId" | "method" | "amountCents" | "installments"
    >,
    day: string,
    id?: string
  ): StoredCharge {
    const createdAt = this.instant(day)
    const charge: StoredCharge = {
      ...terms,
      id: id ?? this.store.nextId("charge"),
      orderRef: orderRefOf(this.count),
      status: "open",
      codes: null,
      createdAt,
      saleId: null,
    }
    this.charges.push(charge)
    return charge
  }

  /** A later minute of `day` each time, so "newest first" is the order made. */
  private instant(day: string): string {
    this.count += 1
    return new Date(
      Date.parse(`${day}T13:00:00Z`) + this.count * 60_000
    ).toISOString()
  }
}

/** A reference of the real shape, one per number. */
function orderRefOf(n: number): string {
  const tail = [n >> 10, n >> 5, n]
    .map((part) => REF_SYMBOLS.charAt(part % 32))
    .join("")
  return `ss-${"k7".repeat(8)}${tail}`
}

function view(charge: StoredCharge): CardCharge {
  return {
    id: charge.id,
    order_ref: charge.orderRef,
    store_id: charge.storeId,
    method: charge.method,
    amount_cents: charge.amountCents,
    installments: charge.installments,
    status: charge.status,
    codes: charge.codes,
    created_at: charge.createdAt,
    sale_id: charge.saleId,
  }
}
