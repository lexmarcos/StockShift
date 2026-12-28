import { http, HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import type { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { createHold, problem, type Hold } from "@/testing/fake-http"
import {
  InventoryCountRoutes,
  type CountFixture,
} from "@/testing/fake-inventory-counts"
import { InventoryLastCostRoutes } from "@/testing/fake-inventory-last-costs"
import { InventoryProductStockRoutes } from "@/testing/fake-inventory-product-stock"
import { InventoryReportRoutes } from "@/testing/fake-inventory-reports"
import { parseIdList, textProblem } from "@/testing/fake-inventory-rules"
import {
  InventoryStockRoutes,
  type StockFixture,
} from "@/testing/fake-inventory-stock"
import {
  InventoryStore,
  type Person,
  type StoredStore,
} from "@/testing/fake-inventory-store"
import {
  InventoryTransferRoutes,
  type TransferFixture,
} from "@/testing/fake-inventory-transfers"
import type {
  InventoryCall,
  InventoryFailure,
  InventoryRoute,
} from "@/testing/fake-inventory-types"
import { InventoryWriteOffRoutes } from "@/testing/fake-inventory-write-offs"
import { companyToday } from "@/utils/expiry"

export type { InventoryCall, InventoryFailure, InventoryRoute }

type Answer = (call: InventoryCall) => Response

const nameBody = z.strictObject({ name: z.string() })
const membersBody = z.strictObject({ user_ids: z.array(z.string()) })
const priceBody = z.strictObject({ sale_price_cents: z.number() })

/**
 * In-memory stand-in for the inventory API (contract v1, phases A and B),
 * on the session of a `FakeAuthApi` and the products of a `FakeCatalogApi`.
 * It keeps the contract's rules: store scope (owners reach every store,
 * anyone else only their stores; another store's ids answer 404),
 * `stores.manage` and `stock.manage` on writes, store names unique ignoring
 * case, archive refused while units are in stock or a transfer or count is
 * open, unit codes with a check character (422 malformed, 404 unknown),
 * idempotent entries, write-offs, transfers and counts, unit status rules
 * (409 naming the unit and why), "other" needing a note, transfers seen by
 * both sides and received/completed only by the destination, one open
 * count per store, in-transit units counted for their destination, and
 * the company-wide last recorded cost per variant (costs only with
 * `costs.view`).
 *
 * @example
 * const inventory = new FakeInventoryApi(auth, catalog).withStore("Natal", { owner: true })
 * renderApp("/estoque", { api: auth, catalog, inventory })
 */
export class FakeInventoryApi {
  readonly requests: Array<{
    route: InventoryRoute
    params: Record<string, string>
    /** The query string as sent (e.g. `product_ids` of a page). */
    query: URLSearchParams
    body: unknown
  }> = []
  readonly store: InventoryStore
  private readonly failures = new Map<InventoryRoute, InventoryFailure>()
  private readonly holds = new Map<InventoryRoute, Hold>()
  private readonly auth: FakeAuthApi
  private readonly stock: InventoryStockRoutes
  private readonly transfers: InventoryTransferRoutes
  private readonly counts: InventoryCountRoutes
  /** `GET /reports/*` of the stock; `reports.pageSize` to reach "Carregar mais". */
  readonly reports: InventoryReportRoutes
  private today: string = companyToday()

  constructor(auth: FakeAuthApi, catalog?: FakeCatalogApi) {
    this.auth = auth
    this.store = new InventoryStore(catalog)
    this.stock = new InventoryStockRoutes(this.store)
    this.transfers = new InventoryTransferRoutes(this.store)
    this.counts = new InventoryCountRoutes(this.store)
    this.reports = new InventoryReportRoutes(this.store)
  }

  /** The company's "today" (`YYYY-MM-DD`), for expiry. */
  onDay(today: string): this {
    this.today = today
    return this
  }

  /** The day this fake judges expiry on (sales share it, like the API's one clock). */
  currentDay(): string {
    return this.today
  }

  /** `GET /stock/overview` pages of `size` (30 by default), to reach "Carregar mais". */
  withOverviewPageSize(size: number): this {
    this.stock.pageSize = size
    return this
  }

  /** The user reaches every store (the company's owner). */
  withOwner(userId: string): this {
    this.store.owners.add(userId)
    return this
  }

  withPerson(person: Person): this {
    this.store.people.set(person.id, person)
    return this
  }

  withStore(
    name: string,
    options: { id?: string; members?: string[]; archived?: boolean } = {}
  ): this {
    this.store.stores.push({
      id: options.id ?? this.store.nextId("store"),
      name,
      archived: options.archived ?? false,
      members: new Set(options.members ?? []),
    })
    return this
  }

  /** Units received in `fixture.store` through a recorded entry. */
  withStock(fixture: StockFixture): this {
    this.stock.seed(fixture, this.today)
    return this
  }

  /** The API from before it compared a used key's request (`fake-used-key.ts`). */
  ignoringOtherRequests(): this {
    this.store.ignoresOtherRequests = true
    return this
  }

  /** An open transfer someone already sent (`codes` must be in stock at `from`). */
  withTransfer(fixture: TransferFixture): this {
    this.transfers.seed(fixture, this.today)
    return this
  }

  /** An open count someone already started, with `scans` read. */
  withCount(fixture: CountFixture): this {
    this.counts.seed(fixture, this.today)
    return this
  }

  withStorePrice(storeName: string, variantId: string, cents: number): this {
    this.store.prices.set(
      `${this.storeNamed(storeName).id}:${variantId}`,
      cents
    )
    return this
  }

  storeNamed(name: string) {
    const store = this.store.stores.find((s) => s.name === name)
    if (!store) throw new Error(`FakeInventoryApi has no store "${name}"`)
    return store
  }

  /** Codes of the units in `storeName` with `status`, oldest first. */
  unitCodes(storeName?: string, status = "in_stock"): string[] {
    const storeId = storeName ? this.storeNamed(storeName).id : undefined
    return this.store.units
      .filter((u) => (storeId ? u.storeId === storeId : true))
      .filter((u) => u.status === status)
      .map((u) => u.code)
  }

  failWith(route: InventoryRoute, failure: InventoryFailure): this {
    this.failures.set(route, failure)
    return this
  }

  recover(route: InventoryRoute): this {
    this.failures.delete(route)
    return this
  }

  hold(route: InventoryRoute): () => void {
    const hold = createHold()
    this.holds.set(route, hold)
    return hold.release
  }

  requestsTo(route: InventoryRoute) {
    return this.requests.filter((request) => request.route === route)
  }

  handlers(): HttpHandler[] {
    const on = (
      method: "get" | "post" | "put" | "patch" | "delete",
      path: string,
      route: InventoryRoute,
      answer: Answer
    ) =>
      http[method](apiUrl(path), ({ request, params }) =>
        this.handle(route, request, params, answer)
      )
    return [
      on("get", "/stores", "stores", (c) => this.listStores(c)),
      on("post", "/stores", "createStore", (c) => this.createStore(c)),
      on("patch", "/stores/:id", "renameStore", (c) => this.renameStore(c)),
      on("post", "/stores/:id/archive", "archiveStore", (c) =>
        this.setArchived(c, true)
      ),
      on("post", "/stores/:id/unarchive", "unarchiveStore", (c) =>
        this.setArchived(c, false)
      ),
      on("get", "/stores/:id/members", "members", (c) => this.members(c)),
      on("put", "/stores/:id/members", "setMembers", (c) => this.setMembers(c)),
      on("get", "/users/:id/stores", "userStores", (c) => this.userStores(c)),
      on("get", "/stores/:id/prices", "prices", (c) => this.prices(c)),
      on("put", "/stores/:id/prices/:variantId", "setPrice", (c) =>
        this.setPrice(c)
      ),
      on("delete", "/stores/:id/prices/:variantId", "clearPrice", (c) =>
        this.clearPrice(c)
      ),
      ...this.stock.handlers(on),
      ...new InventoryProductStockRoutes(this.store).handlers(on),
      ...new InventoryLastCostRoutes(this.store).handlers(on),
      ...new InventoryWriteOffRoutes(this.store).handlers(on),
      ...this.transfers.handlers(on),
      ...this.counts.handlers(on),
      ...this.reports.handlers(on),
    ]
  }

  private async handle(
    route: InventoryRoute,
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
    const response = answer({ body, params, query, me, today: this.today })
    if (failure === "lost-response") {
      // Answered once, then works normally: the retry gets through.
      this.failures.delete(route)
      return HttpResponse.error()
    }
    return response
  }

  // --- stores
  // The API checks the permission first (an extractor), then the input,
  // then whether the caller sees the store (404 for one she can't access).

  private listStores({ me }: InventoryCall): Response {
    const stores = this.store.accessibleStores(me.user_id)
    return HttpResponse.json(stores.map((s) => this.store.storeView(s)))
  }

  private nameTaken(name: string, exceptId?: string): boolean {
    return this.store.stores.some(
      (s) =>
        s.id !== exceptId &&
        s.name.trim().toLowerCase() === name.trim().toLowerCase()
    )
  }

  private createStore({ body, me }: InventoryCall): Response {
    const denied = missing(me, "stores.manage")
    if (denied) return denied
    const { name } = nameBody.parse(body)
    const invalid = textProblem("name", name, 60)
    if (invalid) return problem(422, invalid)
    if (this.nameTaken(name)) return problem(409, NAME_TAKEN)
    const store = {
      id: this.store.nextId("store"),
      name: name.trim(),
      archived: false,
      members: new Set(this.store.owners.has(me.user_id) ? [] : [me.user_id]),
    }
    this.store.stores.push(store)
    return HttpResponse.json(this.store.storeView(store), { status: 201 })
  }

  /** The store the caller sees, or the API's 404. */
  private visibleStore(call: InventoryCall) {
    const id = call.params.id ?? ""
    const store = this.store.stores.find((s) => s.id === id)
    if (!store || !this.store.canAccess(call.me.user_id, id))
      return problem(404, `store ${id} not found`)
    return store
  }

  private renameStore(call: InventoryCall): Response {
    const denied = missing(call.me, "stores.manage")
    if (denied) return denied
    const { name } = nameBody.parse(call.body)
    const invalid = textProblem("name", name, 60)
    if (invalid) return problem(422, invalid)
    const store = this.visibleStore(call)
    if (store instanceof Response) return store
    if (this.nameTaken(name, store.id)) return problem(409, NAME_TAKEN)
    store.name = name.trim()
    return HttpResponse.json(this.store.storeView(store))
  }

  private setArchived(call: InventoryCall, archived: boolean): Response {
    const denied = missing(call.me, "stores.manage")
    if (denied) return denied
    const store = this.visibleStore(call)
    if (store instanceof Response) return store
    const refused = archived && !store.archived && this.archiveRefusal(store)
    if (refused) return problem(409, refused)
    store.archived = archived
    return HttpResponse.json(this.store.storeView(store))
  }

  /** Migration 0017's archive guard, in its order. */
  private archiveRefusal(store: StoredStore): string | null {
    if (this.store.storeView(store).unit_count > 0)
      return `store ${store.name} still has units in stock; write them off or move them first`
    const transferOpen = this.store.transfers.some(
      (t) =>
        t.status === "in_transit" &&
        [t.fromStoreId, t.toStoreId].includes(store.id)
    )
    if (transferOpen)
      return `store ${store.name} has an open transfer; complete it first`
    const countOpen = this.store.counts.some(
      (c) => c.status === "open" && c.storeId === store.id
    )
    if (countOpen)
      return `store ${store.name} has an open count; close it first`
    return null
  }

  /** Members, by name; owners reach every store and are never listed. */
  private memberList(storeId: string) {
    const store = this.store.stores.find((s) => s.id === storeId)
    const ids = [...(store?.members ?? [])].filter(
      (id) => !this.store.owners.has(id)
    )
    return ids
      .map((id) => this.store.person(id, { id, name: id }))
      .toSorted(
        (a, b) =>
          a.display_name
            .toLowerCase()
            .localeCompare(b.display_name.toLowerCase()) ||
          a.email.localeCompare(b.email)
      )
  }

  private members(call: InventoryCall): Response {
    const denied = missingBoth(call.me)
    if (denied) return denied
    const store = this.visibleStore(call)
    if (store instanceof Response) return store
    return HttpResponse.json(this.memberList(store.id))
  }

  private setMembers(call: InventoryCall): Response {
    const denied = missing(call.me, "stores.manage")
    if (denied) return denied
    const { user_ids } = membersBody.parse(call.body)
    const store = this.visibleStore(call)
    if (store instanceof Response) return store
    const unknown = user_ids.find((id) => !this.store.people.has(id))
    if (unknown) return problem(404, `user ${unknown} not found`)
    store.members = new Set(user_ids)
    return HttpResponse.json(this.memberList(store.id))
  }

  private userStores({ me, params }: InventoryCall): Response {
    const denied = missingBoth(me)
    if (denied) return denied
    const userId = params.id ?? ""
    if (!this.store.people.has(userId) && !this.store.owners.has(userId))
      return problem(404, `user ${userId} not found`)
    const callerSees = new Set(
      this.store.accessibleStores(me.user_id).map((s) => s.id)
    )
    return HttpResponse.json(
      this.store
        .accessibleStores(userId)
        .filter((store) => callerSees.has(store.id))
        .map((store) => this.store.storeView(store))
    )
  }

  // --- store prices

  private prices(call: InventoryCall): Response {
    const ids = parseIdList("variant_ids", call.query.get("variant_ids"), 200)
    if (typeof ids === "string") return problem(422, ids)
    const store = this.visibleStore(call)
    if (store instanceof Response) return store
    const unknown = ids.find((id) => this.store.variant(id) === null)
    if (unknown) return problem(404, `variant ${unknown} not found`)
    return HttpResponse.json(
      ids.map((id) => ({
        variant_id: id,
        sale_price_cents: this.store.effectivePrice(store.id, id),
        overridden: this.store.prices.has(`${store.id}:${id}`),
      }))
    )
  }

  private priceTarget(call: InventoryCall) {
    const store = this.visibleStore(call)
    if (store instanceof Response) return store
    const variantId = call.params.variantId ?? ""
    if (!this.store.variant(variantId))
      return problem(404, `variant ${variantId} not found`)
    return { store, variantId }
  }

  private setPrice(call: InventoryCall): Response {
    const denied = missing(call.me, "stores.manage")
    if (denied) return denied
    const { sale_price_cents } = priceBody.parse(call.body)
    if (sale_price_cents < 0)
      return problem(
        422,
        `sale_price_cents: money must be >= 0 cents, got ${sale_price_cents}`
      )
    const target = this.priceTarget(call)
    if (target instanceof Response) return target
    const { store, variantId } = target
    this.store.prices.set(`${store.id}:${variantId}`, sale_price_cents)
    this.store.priceHistory.push({
      storeId: store.id,
      variantId,
      cents: sale_price_cents,
    })
    return HttpResponse.json({
      variant_id: variantId,
      sale_price_cents,
      overridden: true,
    })
  }

  private clearPrice(call: InventoryCall): Response {
    const denied = missing(call.me, "stores.manage")
    if (denied) return denied
    const target = this.priceTarget(call)
    if (target instanceof Response) return target
    const { store, variantId } = target
    this.store.prices.delete(`${store.id}:${variantId}`)
    this.store.priceHistory.push({ storeId: store.id, variantId, cents: null })
    return new HttpResponse(null, { status: 204 })
  }
}

const NAME_TAKEN = "a store with this name already exists (names ignore case)"

function missing(me: InventoryCall["me"], code: string): Response | null {
  return me.permissions.includes(code)
    ? null
    : problem(403, `missing permission ${code}`)
}

/** Members are read with `stores.manage` or `users.manage`. */
function missingBoth(me: InventoryCall["me"]): Response | null {
  const allowed = ["stores.manage", "users.manage"].some((code) =>
    me.permissions.includes(code)
  )
  return allowed
    ? null
    : problem(403, "missing permission: needs stores.manage or users.manage")
}
