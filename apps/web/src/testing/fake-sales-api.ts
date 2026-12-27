import { http, HttpResponse, type HttpHandler } from "msw"

import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import { createHold, problem, type Hold } from "@/testing/fake-http"
import type {
  FakeInventoryApi,
  InventoryFailure,
} from "@/testing/fake-inventory-api"
import type {
  ChargeFixture,
  SalesChargeBook,
} from "@/testing/fake-sales-charges"
import {
  SalesCustomerRoutes,
  type SalesCall,
  type SalesOn,
  type SalesRoute,
  type StoredCustomer,
} from "@/testing/fake-sales-customers"
import {
  type CustomerPaymentFixture,
  type SalesFiadoBook,
} from "@/testing/fake-sales-fiado"
import type { PaymentLinkFixture } from "@/testing/fake-sales-link-rules"
import type { SalesLinkBook } from "@/testing/fake-sales-links"
import type { OldDebtFixture } from "@/testing/fake-sales-old-debts"
import { SalesReportRoutes } from "@/testing/fake-sales-reports"
import { SalesSaleRoutes } from "@/testing/fake-sales-sales"
import type { SaleFixture } from "@/testing/fake-sales-views"

export type { SalesRoute }

type Answer = (call: SalesCall) => Response

/**
 * In-memory stand-in for the sales API (`/sales/*`, `/customers/*`), on
 * the session of a `FakeAuthApi` and the stock of a `FakeInventoryApi`:
 * selling moves the fake units to `sold` (and a cancellation back to
 * `in_stock`), with the API's movements, so inventory screens agree. It
 * keeps the contract's check order and exact English details: permission
 * first (sales.create sells and edits customers, sales.cancel cancels,
 * either reads), then the input, then store and unit visibility, then the
 * money ("payments add up to…"), then the units' refusals; idempotent by
 * key; costs and profit only with costs.view. Fiado (`fake-sales-fiado.ts`):
 * installments, customer payments, accounts and the late list, judged on
 * the inventory fake's day (`inventory.onDay(…)` moves it); old debts
 * (`fake-sales-old-debts.ts`), which payments settle first. Card charges
 * (`fake-sales-charges.ts`): made, answered, listed and paid into sales,
 * and the public return, which needs no session. Payment links
 * (`fake-sales-links.ts`): off until `withLinks()`. Reports
 * (`fake-sales-reports.ts`): added up from all of it.
 *
 * @example
 * const sales = new FakeSalesApi(auth, inventory).withCustomer({ name: "Maria" })
 * renderApp("/vendas/nova", { api: auth, catalog, inventory, sales })
 */
export class FakeSalesApi {
  readonly requests: Array<{
    route: SalesRoute
    params: Record<string, string>
    query: URLSearchParams
    body: unknown
  }> = []
  readonly customers = new SalesCustomerRoutes()
  readonly sales: SalesSaleRoutes
  /** `GET /reports/*` of the sales; `reports.pageSize` to reach "Carregar mais". */
  readonly reports: SalesReportRoutes
  private readonly failures = new Map<SalesRoute, InventoryFailure>()
  private readonly holds = new Map<SalesRoute, Hold>()
  private readonly auth: FakeAuthApi
  private readonly inventory: FakeInventoryApi

  constructor(auth: FakeAuthApi, inventory: FakeInventoryApi) {
    this.auth = auth
    this.inventory = inventory
    this.sales = new SalesSaleRoutes(inventory.store, this.customers)
    this.reports = new SalesReportRoutes(inventory.store, this.customers, {
      sales: () => this.sales.sales,
      fiado: this.sales.fiadoBook,
    })
  }

  withCustomer(input: {
    id?: string
    name: string
    phone?: string | null
    archived?: boolean
  }): this {
    this.customers.add(input)
    return this
  }

  /** A sale someone already made (its units must be in stock in `store`). */
  withSale(fixture: SaleFixture): this {
    this.sales.seed(fixture, this.inventory.currentDay())
    return this
  }

  /** `GET /sales` and `GET /receivables/late` pages of `size` (30 by default), to reach "Carregar mais". */
  withPageSize(size: number): this {
    this.sales.pageSize = size
    this.sales.fiadoBook.latePageSize = size
    return this
  }

  /**
   * A payment someone else received from a customer (on the fake's day),
   * settling their open installments in every store, oldest first.
   */
  withCustomerPayment(fixture: CustomerPaymentFixture): this {
    this.sales.fiadoBook.seedPayment(fixture, this.inventory.currentDay())
    return this
  }

  /** What a customer owed on a paper card, recorded before the test. */
  withOldDebt(fixture: OldDebtFixture): this {
    this.fiado.oldDebts.seed(fixture, this.inventory.currentDay())
    return this
  }

  /** Installments, old debts and customer payments, to assert on. */
  get fiado(): SalesFiadoBook {
    return this.sales.fiadoBook
  }

  /** Card charges made in InfinitePay's app, to assert on and to come back from. */
  get charges(): SalesChargeBook {
    return this.sales.charges
  }

  /** A charge made before the test (approved by default), on the fake's day. */
  withCharge(fixture: ChargeFixture): this {
    this.charges.seed(fixture, this.inventory.currentDay())
    return this
  }

  /** Payment links, to assert on and to move their clock. */
  get links(): SalesLinkBook {
    return this.sales.links
  }

  /** The company has an InfinitePay account to charge by link. */
  withLinks(): this {
    this.links.enabled = true
    return this
  }

  /** A link someone else made before the test (waiting for 24 h by default). */
  withPaymentLink(fixture: PaymentLinkFixture): this {
    this.links.seed(fixture, this.inventory.currentDay())
    return this
  }

  customer(name: string): StoredCustomer {
    const found = this.customers.customers.find((c) => c.name === name)
    if (!found) throw new Error(`FakeSalesApi has no customer "${name}"`)
    return found
  }

  failWith(route: SalesRoute, failure: InventoryFailure): this {
    this.failures.set(route, failure)
    return this
  }

  recover(route: SalesRoute): this {
    this.failures.delete(route)
    return this
  }

  hold(route: SalesRoute): () => void {
    const hold = createHold()
    this.holds.set(route, hold)
    return hold.release
  }

  requestsTo(route: SalesRoute) {
    return this.requests.filter((request) => request.route === route)
  }

  handlers(): HttpHandler[] {
    const on: SalesOn = (method, path, route, answer) =>
      http[method](apiUrl(path), ({ request, params }) =>
        this.handle(route, request, params, answer)
      )
    return [
      ...this.sales.handlers(on),
      ...this.customers.handlers(on),
      ...this.reports.handlers(on),
      http.post(apiUrl("/card-charge-returns"), ({ request }) =>
        this.handleReturn(request)
      ),
    ]
  }

  /** The one route without a session: InfinitePay may come back anywhere. */
  private async handleReturn(request: Request): Promise<Response> {
    const route = "cardChargeReturn"
    const body: unknown = await request.json()
    const query = new URL(request.url).searchParams
    this.requests.push({ route, params: {}, query, body })
    const hold = this.holds.get(route)
    this.holds.delete(route)
    await hold?.promise
    const failure = this.failures.get(route)
    if (failure === "network") return HttpResponse.error()
    if (failure && failure !== "lost-response")
      return problem(failure.status, failure.detail ?? "scripted failure")
    return this.charges.receive(body, this.inventory.currentDay())
  }

  private async handle(
    route: SalesRoute,
    request: Request,
    raw: Record<string, string | readonly string[] | undefined>,
    answer: Answer
  ): Promise<Response> {
    const params: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw)) params[key] = String(value)
    const text = await request.text()
    const body: unknown = text === "" ? undefined : JSON.parse(text)
    const query = new URL(request.url).searchParams
    this.requests.push({ route, params, query, body })
    const hold = this.holds.get(route)
    this.holds.delete(route)
    await hold?.promise
    const me = this.auth.sessionUser()
    if (me === null) return problem(401, "authentication required")
    const failure = this.failures.get(route)
    if (failure === "network") return HttpResponse.error()
    if (failure && failure !== "lost-response")
      return problem(failure.status, failure.detail ?? "scripted failure")
    const today = this.inventory.currentDay()
    const response = answer({ body, params, query, me, today })
    if (failure === "lost-response") {
      // Answered once, then works normally: the retry gets through.
      this.failures.delete(route)
      return HttpResponse.error()
    }
    return response
  }
}
