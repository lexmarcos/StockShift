import { HttpResponse, type HttpHandler } from "msw"

import { problem } from "@/testing/fake-http"
import { noteOf, parseUnitCodes } from "@/testing/fake-inventory-rules"
import type { InventoryStore, StoredUnit } from "@/testing/fake-inventory-store"
import {
  needsCreate,
  type SalesCall,
  type SalesCustomerRoutes,
  type SalesOn,
} from "@/testing/fake-sales-customers"
import {
  changeRefusal,
  confirmLinkBody,
  createLinkBody,
  deadlineOf,
  descriptionOf,
  HOLD_MARGIN_MS,
  LINK_LIFETIME_MS,
  MIN_LINK_CENTS,
  noAddressBecause,
  utcText,
  type FakeInfinitePay,
  type PaymentLinkFixture,
  type StoredLink,
} from "@/testing/fake-sales-link-rules"
import { LinkViews } from "@/testing/fake-sales-link-views"
import {
  discountCents,
  discountOf,
  type FakeDiscount,
} from "@/testing/fake-sales-rules"
import type { UrlProblem, UserRef } from "@/types/api"

// Payment links of FakeSalesApi, in the API's check order with its exact
// details (apps/api sales `app/payment_links.rs`, `payment_link_decisions.rs`,
// `payment_link_read.rs`; migrations 0026–0027). Off until `enabled`, like
// the API without a key: creating and asking for an address answer 503, the
// rest works. It never reaches InfinitePay: `infinitePay` says what it would
// do. Real instants (a link lives 24 h), moved by `passHours`.

type Asked = {
  storeId: string
  key: string
  codes: string[]
  customerId: string | null
  discount: FakeDiscount
  note: string | null
}

/** What links need of the sales: judging a unit, and making the sale. */
export type LinkSales = {
  refusal: (
    unit: StoredUnit,
    storeId: string,
    today: string,
    link?: string
  ) => string | null
  makeSale: (link: StoredLink, by: UserRef, today: string) => string
}

const SEEDER: UserRef = { id: "seeder", display_name: "Outra vendedora" }

export class SalesLinkBook {
  readonly links: StoredLink[] = []
  enabled = false
  infinitePay: FakeInfinitePay = "answers"
  pageSize = 30
  private shift = 0
  private readonly store: InventoryStore
  private readonly customers: SalesCustomerRoutes
  private readonly sales: LinkSales
  private readonly views: LinkViews

  constructor(
    store: InventoryStore,
    customers: SalesCustomerRoutes,
    sales: LinkSales
  ) {
    this.store = store
    this.customers = customers
    this.sales = sales
    this.views = new LinkViews(store, customers)
    store.reservedBy = (code, except) => this.reservedBy(code, except)
  }

  handlers(on: SalesOn): HttpHandler[] {
    const path = "/payment-links/:id"
    return [
      on(
        "get",
        "/payment-links/availability",
        "paymentLinkAvailability",
        (c) =>
          needsCreate(c) ??
          HttpResponse.json({ available: this.enabled, automatic: false })
      ),
      on("post", "/payment-links", "createPaymentLink", (c) => this.create(c)),
      on("get", "/payment-links", "paymentLinks", (c) => this.list(c)),
      on("get", path, "paymentLink", (c) =>
        this.withLink(c, (link) =>
          HttpResponse.json(this.views.view(link, this.now()))
        )
      ),
      on("post", `${path}/url`, "paymentLinkUrl", (c) => this.retryUrl(c)),
      on("post", `${path}/confirm`, "confirmPaymentLink", (c) =>
        this.confirm(c)
      ),
      on("post", `${path}/give-up`, "giveUpPaymentLink", (c) =>
        this.decide(c, "cancelled")
      ),
      on("post", `${path}/sell`, "sellPaymentLink", (c) => this.sell(c)),
      on("post", `${path}/refund`, "refundPaymentLink", (c) =>
        this.decide(c, "refunded")
      ),
    ]
  }

  now(): number {
    return Date.now() + this.shift
  }

  /** Moves the API's clock (deadlines and reservations) `hours` ahead. */
  passHours(hours: number): void {
    this.shift += hours * 3_600_000
  }

  byId(id: string): StoredLink {
    const found = this.links.find((l) => l.id === id)
    if (!found) throw new Error(`FakeSalesApi has no payment link ${id}`)
    return found
  }

  /** The last one made, to assert on. */
  latest(): StoredLink {
    const last = this.links.at(-1)
    if (!last) throw new Error("FakeSalesApi made no payment link")
    return last
  }

  /** Someone else's link; a `sold` one made its sale on `today`. */
  seed(fixture: PaymentLinkFixture, today: string): StoredLink {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store)
      throw new Error(`FakeInventoryApi has no store "${fixture.store}"`)
    const left = (fixture.hoursLeft ?? 24) * 3_600_000
    const link = this.add(
      {
        storeId: store.id,
        key: this.store.nextId("seed-link-key"),
        codes: [...fixture.codes],
        customerId: fixture.customerId ?? null,
        discount: { kind: "cents", cents: fixture.discountCents ?? 0 },
        note: fixture.note ?? null,
      },
      SEEDER,
      this.now() + left - LINK_LIFETIME_MS
    )
    if (fixture.id) link.id = fixture.id
    link.url = fixture.url === undefined ? addressOf(link) : fixture.url
    link.status = fixture.status ?? "waiting"
    if (link.status === "waiting") return link
    link.decidedAt = this.now()
    link.decidedBy = SEEDER
    if (link.status !== "cancelled") link.method = fixture.method ?? "pix"
    if (link.status === "sold")
      link.saleId = this.sales.makeSale(link, SEEDER, today)
    if (link.status === "paid" || link.status === "refunded") {
      link.unsold = fixture.unsold ?? {
        reason: "given_up",
        detail: "it was given up before its payment was confirmed",
      }
    }
    if (link.status === "refunded") link.refundedAt = this.now()
    return link
  }

  /** Why a waiting link holds the unit now, or null. */
  private reservedBy(code: string, except?: string): string | null {
    const holder = this.links.find(
      (l) =>
        l.id !== except &&
        l.status === "waiting" &&
        this.now() < deadlineOf(l) + HOLD_MARGIN_MS &&
        l.lines.some((line) => line.code === code)
    )
    if (!holder) return null
    return `reserved by a payment link until ${utcText(deadlineOf(holder) + HOLD_MARGIN_MS)}`
  }

  // --- making one (`create_link`, `store_link`)

  private create(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const input = createLinkBody.parse(call.body)
    const discount = discountOf(input.discount)
    if ("problem" in discount) return problem(422, discount.problem)
    if (!this.enabled) return notConfigured()
    const codes = parseUnitCodes(input.unit_codes)
    if (typeof codes === "string") return problem(422, codes)
    const note = noteOf(input.note)
    if (typeof note === "object" && note !== null)
      return problem(422, note.problem)
    const asked: Asked = {
      storeId: input.store_id,
      key: input.idempotency_key,
      codes,
      customerId: input.customer_id ?? null,
      discount,
      note,
    }
    const used = this.links.find((l) => l.key === asked.key)
    if (used) return this.replay(used, asked)
    return this.reserve(call, asked)
  }

  private replay(used: StoredLink, asked: Asked): Response {
    const codes = asked.codes.toSorted().join()
    const same =
      used.storeId === asked.storeId &&
      used.customerId === asked.customerId &&
      used.note === asked.note &&
      used.discount === discountCents(asked.discount, used.subtotal) &&
      used.lines.map((line) => line.code).join() === codes
    if (!same)
      return problem(
        409,
        `idempotency key ${asked.key} was already used by another request`
      )
    return this.withAddress(used, 200)
  }

  private reserve(call: SalesCall, asked: Asked): Response {
    const { storeId, customerId } = asked
    if (!this.store.canAccess(call.me.user_id, storeId))
      return problem(404, `store ${storeId} not found`)
    const units = this.store.lockUnits(call.me.user_id, asked.codes, {
      storeId,
      action: "sold",
    })
    if (units instanceof Response) return units
    const customer = this.customers.find(customerId)
    if (customerId !== null && !customer)
      return problem(404, `customer ${customerId} not found`)
    const subtotal = this.priceOf(storeId, asked.codes)
    const discount = discountCents(asked.discount, subtotal)
    if (discount > subtotal)
      return problem(
        422,
        `discount of ${discount} cents is more than the subtotal of ${subtotal} cents`
      )
    const total = subtotal - discount
    if (total < MIN_LINK_CENTS)
      return problem(
        422,
        `a payment link charges at least ${MIN_LINK_CENTS} cents, got a total of ${total} cents`
      )
    if (customer?.archived)
      return problem(
        409,
        `customer ${customer.id} is archived; unarchive them to sell to them`
      )
    const refused = this.unitProblem(units, storeId, call.today)
    if (refused) return problem(409, refused)
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    return this.withAddress(this.add(asked, by, this.now()), 201)
  }

  private priceOf(storeId: string, codes: readonly string[]): number {
    return codes
      .map((code) => this.store.unitByCode(code).variantId)
      .reduce((sum, id) => sum + this.store.effectivePrice(storeId, id), 0)
  }

  /** In code order: what a sale refuses, then a lot that dies before the link. */
  private unitProblem(
    units: readonly StoredUnit[],
    storeId: string,
    today: string
  ): string | null {
    const lastDay = new Date(this.now() + LINK_LIFETIME_MS - 3 * 3_600_000)
      .toISOString()
      .slice(0, 10)
    const ordered = units.toSorted((a, b) => a.code.localeCompare(b.code))
    for (const unit of ordered) {
      const why = this.sales.refusal(unit, storeId, today)
      if (why) return `unit ${unit.code} can't be sold: ${why}`
    }
    for (const unit of ordered) {
      const expiresOn = this.store.lot(unit.lotId).expires_on
      if (expiresOn != null && expiresOn < lastDay)
        return `unit ${unit.code} expires on ${expiresOn}, before the payment link does`
    }
    return null
  }

  private add(asked: Asked, by: UserRef, createdAt: number): StoredLink {
    const lines = asked.codes.toSorted().map((code) => ({
      code,
      priceCents: this.priceOf(asked.storeId, [code]),
    }))
    const subtotal = lines.reduce((sum, line) => sum + line.priceCents, 0)
    const first = this.store.unitLine(
      this.store.unitByCode(lines[0]?.code ?? "")
    )
    const link: StoredLink = {
      id: this.store.nextId("link"),
      key: asked.key,
      storeId: asked.storeId,
      status: "waiting",
      url: null,
      description: descriptionOf(first.variant, lines.length),
      createdAt,
      createdBy: by,
      customerId: asked.customerId,
      note: asked.note,
      lines,
      subtotal,
      discount: discountCents(asked.discount, subtotal),
      method: null,
      unsold: null,
      decidedAt: null,
      decidedBy: null,
      saleId: null,
      refundedAt: null,
    }
    this.links.push(link)
    return link
  }

  // --- its address (`with_address`, `retry_url`)

  private withAddress(link: StoredLink, status: number): Response {
    let why: UrlProblem | null = null
    if (noAddressBecause(link, this.now()) === null) {
      if (this.infinitePay === "answers") link.url = addressOf(link)
      else why = this.infinitePay
    }
    return HttpResponse.json(
      { ...this.views.view(link, this.now()), url_problem: why },
      { status }
    )
  }

  private retryUrl(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    if (!this.enabled) return notConfigured()
    return this.withLink(call, (link) => {
      const why = noAddressBecause(link, this.now())
      return why
        ? problem(409, `payment link ${link.id} can't get an address: ${why}`)
        : this.withAddress(link, 200)
    })
  }

  // --- deciding (`payment_link_decisions.rs`, `sales_settle_payment_link`)

  private confirm(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const { method } = confirmLinkBody.parse(call.body)
    if (method !== "pix" && method !== "credit_card")
      return problem(
        422,
        `method ${JSON.stringify(method)} can't pay a payment link, expected pix or credit_card`
      )
    return this.withLink(call, (link) => {
      if (link.status === "refunded") return refuse(link, "paid")
      if (link.status === "waiting" || link.status === "cancelled") {
        const givenUp = link.status === "cancelled"
        link.method = method
        this.settle(call, link, givenUp)
      }
      return HttpResponse.json(this.views.view(link, this.now()))
    })
  }

  private sell(call: SalesCall): Response {
    return this.withLink(call, (link) => {
      if (link.status === "sold")
        return HttpResponse.json(this.views.view(link, this.now()))
      if (link.status !== "paid") return refuse(link, "sold")
      this.settle(call, link, false)
      return HttpResponse.json(this.views.view(link, this.now()))
    })
  }

  /** `sales_try_link_sale`: sold, or paid with why not. */
  private settle(call: SalesCall, link: StoredLink, givenUp: boolean): void {
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    link.decidedAt = this.now()
    link.decidedBy = by
    link.unsold = givenUp
      ? {
          reason: "given_up",
          detail: "it was given up before its payment was confirmed",
        }
      : this.whyUnsold(link, call.today)
    link.status = link.unsold ? "paid" : "sold"
    if (!link.unsold) link.saleId = this.sales.makeSale(link, by, call.today)
  }

  private whyUnsold(link: StoredLink, today: string): StoredLink["unsold"] {
    for (const { code } of link.lines) {
      const unit = this.store.unitByCode(code)
      const why = this.sales.refusal(unit, link.storeId, today, link.id)
      if (why)
        return {
          reason: "unit_unavailable",
          detail: `unit ${code} can't be sold: ${why}`,
        }
    }
    const customer = this.customers.find(link.customerId)
    if (!customer?.archived) return null
    return {
      reason: "customer_archived",
      detail: `customer ${customer.id} is archived; unarchive them to sell to them`,
    }
  }

  private decide(call: SalesCall, to: "cancelled" | "refunded"): Response {
    return this.withLink(call, (link) => {
      if (changeRefusal(link.status, to) !== null) return refuse(link, to)
      if (link.status === to)
        return HttpResponse.json(this.views.view(link, this.now()))
      link.status = to
      if (to === "refunded") link.refundedAt = this.now()
      else {
        link.decidedAt = this.now()
        link.decidedBy = {
          id: call.me.user_id,
          display_name: call.me.display_name,
        }
      }
      return HttpResponse.json(this.views.view(link, this.now()))
    })
  }

  // --- reading (`payment_link_read.rs`)

  private withLink(
    call: SalesCall,
    answer: (link: StoredLink) => Response
  ): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const id = call.params.id ?? ""
    const link = this.links.find((l) => l.id === id)
    if (!link || !this.store.canAccess(call.me.user_id, link.storeId))
      return problem(404, `payment link ${id} not found`)
    return answer(link)
  }

  private list(call: SalesCall): Response {
    const denied = needsCreate(call)
    if (denied) return denied
    const storeId = call.query.get("store_id")
    if (storeId === null)
      return problem(
        422,
        "query: Failed to deserialize query string: missing field `store_id`"
      )
    const statuses =
      call.query.get("given_up") === "true"
        ? ["cancelled"]
        : ["waiting", "paid"]
    const items = this.links
      .filter((l) => l.storeId === storeId && statuses.includes(l.status))
      .filter((l) => this.store.canAccess(call.me.user_id, l.storeId))
      .toSorted((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
    const offset = Number(call.query.get("cursor") ?? "0")
    const next = offset + this.pageSize
    return HttpResponse.json({
      items: items
        .slice(offset, next)
        .map((l) => this.views.summary(l, this.now())),
      next_cursor: next < items.length ? String(next) : null,
    })
  }
}

function addressOf(link: StoredLink): string {
  return `https://checkout.infinitepay.com.br/acme?lenc=${link.id}`
}

function notConfigured(): Response {
  return problem(503, "payment links are not configured")
}

function refuse(link: StoredLink, to: StoredLink["status"]): Response {
  const why = changeRefusal(link.status, to) ?? ""
  return problem(409, `payment link ${link.id} can't be ${to}: ${why}`)
}
