import { http, HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { companyToday } from "@/features/inventory/utils/expiry"
import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import type { FakeCatalogApi } from "@/testing/fake-catalog-api"
import { createHold, problem, type Hold } from "@/testing/fake-http"
import { foldText, storeNameProblem } from "@/testing/fake-inventory-rules"
import {
  InventoryStockRoutes,
  type StockFixture,
} from "@/testing/fake-inventory-stock"
import { InventoryStore, type Person } from "@/testing/fake-inventory-store"
import type {
  InventoryCall,
  InventoryFailure,
  InventoryRoute,
} from "@/testing/fake-inventory-types"

export type { InventoryCall, InventoryFailure, InventoryRoute }

type Answer = (call: InventoryCall) => Response

const nameBody = z.strictObject({ name: z.string() })
const membersBody = z.strictObject({ user_ids: z.array(z.string()) })
const priceBody = z.strictObject({ sale_price_cents: z.number() })

/**
 * In-memory stand-in for the inventory API (contract v1, phase A), on the
 * session of a `FakeAuthApi` and the products of a `FakeCatalogApi`. It
 * keeps the contract's rules: store scope (owners reach every store, anyone
 * else only their stores; another store's ids answer 404), `stores.manage`
 * and `stock.manage` on writes, store names unique ignoring case, archive
 * refused while units are in stock, unit codes with a check character (422
 * malformed, 404 unknown), idempotent entries and write-offs, unit status
 * rules (409 naming the unit and why) and "other" needing a note.
 *
 * @example
 * const inventory = new FakeInventoryApi(auth, catalog).withStore("Natal", { owner: true })
 * renderApp("/estoque", { api: auth, catalog, inventory })
 */
export class FakeInventoryApi {
  readonly requests: Array<{
    route: InventoryRoute
    params: Record<string, string>
    body: unknown
  }> = []
  readonly store: InventoryStore
  private readonly failures = new Map<InventoryRoute, InventoryFailure>()
  private readonly holds = new Map<InventoryRoute, Hold>()
  private readonly auth: FakeAuthApi
  private readonly stock: InventoryStockRoutes
  private today: string = companyToday()

  constructor(auth: FakeAuthApi, catalog?: FakeCatalogApi) {
    this.auth = auth
    this.store = new InventoryStore(catalog)
    this.stock = new InventoryStockRoutes(this.store)
  }

  /** The company's "today" (`YYYY-MM-DD`), for expiry. */
  onDay(today: string): this {
    this.today = today
    return this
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
    this.requests.push({ route, params, body })
    const hold = this.holds.get(route)
    this.holds.delete(route)
    await hold?.promise
    const me = this.auth.sessionUser()
    if (me === null) return problem(401, "authentication required")
    const failure = this.failures.get(route)
    if (failure === "network") return HttpResponse.error()
    if (failure && failure !== "lost-response")
      return problem(failure.status, failure.detail ?? "scripted failure")
    const query = new URL(request.url).searchParams
    const response = answer({ body, params, query, me, today: this.today })
    if (failure === "lost-response") {
      // Answered once, then works normally: the retry gets through.
      this.failures.delete(route)
      return HttpResponse.error()
    }
    return response
  }

  // --- stores

  private listStores({ me }: InventoryCall): Response {
    const stores = this.store.accessibleStores(me.user_id)
    return HttpResponse.json(stores.map((s) => this.store.storeView(s)))
  }

  private nameTaken(name: string, exceptId?: string): boolean {
    return this.store.stores.some(
      (s) =>
        s.id !== exceptId && foldText(s.name.trim()) === foldText(name.trim())
    )
  }

  private createStore({ body, me }: InventoryCall): Response {
    if (!me.permissions.includes("stores.manage"))
      return problem(403, "missing permission: stores.manage")
    const { name } = nameBody.parse(body)
    const invalid = storeNameProblem(name)
    if (invalid) return problem(422, invalid)
    if (this.nameTaken(name))
      return problem(409, "a store with this name already exists")
    const store = {
      id: this.store.nextId("store"),
      name: name.trim(),
      archived: false,
      members: new Set(this.store.owners.has(me.user_id) ? [] : [me.user_id]),
    }
    this.store.stores.push(store)
    return HttpResponse.json(this.store.storeView(store), { status: 201 })
  }

  /** The store, or the 404/403 the API answers (404 first: no peeking). */
  private managedStore(call: InventoryCall) {
    const id = call.params.id ?? ""
    const store = this.store.stores.find((s) => s.id === id)
    if (!store || !this.store.canAccess(call.me.user_id, id))
      return problem(404, `store ${id} not found`)
    if (!call.me.permissions.includes("stores.manage"))
      return problem(403, "missing permission: stores.manage")
    return store
  }

  private renameStore(call: InventoryCall): Response {
    const store = this.managedStore(call)
    if (store instanceof Response) return store
    const { name } = nameBody.parse(call.body)
    const invalid = storeNameProblem(name)
    if (invalid) return problem(422, invalid)
    if (this.nameTaken(name, store.id))
      return problem(409, "a store with this name already exists")
    store.name = name.trim()
    return HttpResponse.json(this.store.storeView(store))
  }

  private setArchived(call: InventoryCall, archived: boolean): Response {
    const store = this.managedStore(call)
    if (store instanceof Response) return store
    const inStock = this.store.storeView(store).unit_count
    if (archived && inStock > 0)
      return problem(
        409,
        `store ${store.id} still has ${inStock} units in stock`
      )
    store.archived = archived
    return HttpResponse.json(this.store.storeView(store))
  }

  private members(call: InventoryCall): Response {
    const store = this.managedStore(call)
    if (store instanceof Response) return store
    const people = [...store.members].map((id) =>
      this.store.person(id, { id, name: id })
    )
    return HttpResponse.json(
      people.toSorted((a, b) => a.display_name.localeCompare(b.display_name))
    )
  }

  private setMembers(call: InventoryCall): Response {
    const store = this.managedStore(call)
    if (store instanceof Response) return store
    const { user_ids } = membersBody.parse(call.body)
    const unknown = user_ids.find((id) => !this.store.people.has(id))
    if (unknown) return problem(422, `user ${unknown} not found`)
    store.members = new Set(user_ids)
    return HttpResponse.json(this.store.storeView(store))
  }

  private userStores({ me, params }: InventoryCall): Response {
    const allowed = ["users.manage", "stores.manage"].some((code) =>
      me.permissions.includes(code)
    )
    if (!allowed)
      return problem(403, "missing permission: users.manage or stores.manage")
    const userId = params.id ?? ""
    return HttpResponse.json(
      this.store
        .accessibleStores(userId)
        .map((store) => this.store.storeView(store))
    )
  }

  // --- store prices

  private readableStore(call: InventoryCall) {
    const id = call.params.id ?? ""
    const store = this.store.stores.find((s) => s.id === id)
    if (!store || !this.store.canAccess(call.me.user_id, id))
      return problem(404, `store ${id} not found`)
    return store
  }

  private prices(call: InventoryCall): Response {
    const store = this.readableStore(call)
    if (store instanceof Response) return store
    const ids = (call.query.get("variant_ids") ?? "").split(",").filter(Boolean)
    const known = ids.filter((id) => this.store.variant(id) !== null)
    return HttpResponse.json(
      known.map((id) => ({
        variant_id: id,
        sale_price_cents: this.store.effectivePrice(store.id, id),
        overridden: this.store.prices.has(`${store.id}:${id}`),
      }))
    )
  }

  private setPrice(call: InventoryCall): Response {
    const store = this.managedStore(call)
    if (store instanceof Response) return store
    const variantId = call.params.variantId ?? ""
    if (!this.store.variant(variantId))
      return problem(404, `variant ${variantId} not found`)
    const { sale_price_cents } = priceBody.parse(call.body)
    if (
      !Number.isInteger(sale_price_cents) ||
      sale_price_cents < 0 ||
      sale_price_cents > 99_999_999
    )
      return problem(
        422,
        `sale_price_cents must be 0 to 99999999, got ${sale_price_cents}`
      )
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
    const store = this.managedStore(call)
    if (store instanceof Response) return store
    const variantId = call.params.variantId ?? ""
    this.store.prices.delete(`${store.id}:${variantId}`)
    this.store.priceHistory.push({ storeId: store.id, variantId, cents: null })
    return new HttpResponse(null, { status: 204 })
  }
}
