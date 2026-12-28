import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  addDays,
  expiryProblem,
  foldText,
  noteOf,
  parseUnitCode,
  shownCost,
  textProblem,
} from "@/testing/fake-inventory-rules"
import type { InventoryStore, StoredUnit } from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
import { STOCK_MANAGE_MISSING } from "@/testing/fake-inventory-write-offs"
import { keyMade, keyReused, sameFacts } from "@/testing/fake-used-key"
import type { Entry, EntryItemView, EntryKind, Movement } from "@/types/api"

// Entries, units and stock views of FakeInventoryApi.

/**
 * An entry as `call.me` sees it: unit costs only with `costs.view` (the
 * API's `CostSight`; created and replayed entries included).
 */
function costSeenBy(call: InventoryCall, entry: Entry): Entry {
  return {
    ...entry,
    items: entry.items.map((item) => ({
      ...item,
      unit_cost_cents: shownCost(call.me, item.unit_cost_cents ?? 0),
    })),
  }
}

/** Units for a test: received in `store` through an entry like any other. */
export type StockFixture = {
  store: string
  variantId: string
  quantity: number
  costCents?: number
  lotCode?: string | null
  expiresOn?: string | null
  /** "opening" = stock already owned; an order otherwise. */
  kind?: EntryKind
}

const entryBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  kind: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  items: z.array(
    z.strictObject({
      variant_id: z.string(),
      lot_code: z.string().nullable().optional(),
      expires_on: z.string().nullable().optional(),
      quantity: z.number(),
      unit_cost_cents: z.number(),
    })
  ),
})

const OVERVIEW_PAGE_SIZE = 30

export class InventoryStockRoutes {
  /** Smaller pages make "Carregar mais" testable. */
  pageSize = OVERVIEW_PAGE_SIZE
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("post", "/stock/entries", "createEntry", (c) => this.createEntry(c)),
      on("get", "/stock/entries", "entries", (c) => this.listEntries(c)),
      on("get", "/stock/entries/:id", "entry", (c) => this.entry(c)),
      on("get", "/stock/units/:code", "unit", (c) => this.unit(c)),
      on("get", "/stock/variants/:id", "variantStock", (c) =>
        this.variantStock(c)
      ),
      on("get", "/stock/overview", "overview", (c) => this.overview(c)),
    ]
  }

  seed(fixture: StockFixture, today: string): void {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store)
      throw new Error(`FakeInventoryApi has no store "${fixture.store}"`)
    this.record(
      {
        store_id: store.id,
        idempotency_key: this.store.nextId("seed"),
        kind: fixture.kind,
        items: [
          {
            variant_id: fixture.variantId,
            lot_code: fixture.lotCode ?? null,
            expires_on: fixture.expiresOn ?? null,
            quantity: fixture.quantity,
            unit_cost_cents: fixture.costCents ?? 1000,
          },
        ],
      },
      { id: "seeder", display_name: "Estoque inicial" },
      `${today}T12:00:00Z`
    )
  }

  // --- entries

  private createEntry(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const input = entryBody.parse(call.body)
    const invalid = entryProblem(input)
    if (invalid) return problem(422, invalid)
    const replayed = this.replay(call, input)
    if (replayed) return replayed
    const store = this.store.stores.find((s) => s.id === input.store_id)
    if (!store || !this.store.canAccess(call.me.user_id, store.id))
      return problem(404, `store ${input.store_id} not found`)
    const unknown = input.items.find((i) => !this.store.variant(i.variant_id))
    if (unknown) return problem(404, `variant ${unknown.variant_id} not found`)
    if (store.archived)
      return problem(
        409,
        `store ${store.id} is archived; unarchive it before adding stock`
      )
    const entry = this.record(
      input,
      { id: call.me.user_id, display_name: call.me.display_name },
      `${call.today}T15:00:00Z`
    )
    return HttpResponse.json(costSeenBy(call, entry), { status: 201 })
  }

  /** The key's entry: the request that made it → 200, another → 409. */
  private replay(
    call: InventoryCall,
    input: z.infer<typeof entryBody>
  ): Response | null {
    const key = input.idempotency_key
    const id = this.store.entryKeys.get(key)
    if (!id) return null
    const entry = this.store.entries.find((e) => e.id === id)
    if (!entry || !this.store.canAccess(call.me.user_id, entry.store.id))
      return keyReused(key)
    const same = sameFacts(recordedFacts(entry), askedFacts(input))
    if (!same && !this.store.ignoresOtherRequests)
      return keyMade(key, "entry", entry.id)
    return HttpResponse.json(costSeenBy(call, entry), { status: 200 })
  }

  private record(
    input: z.infer<typeof entryBody>,
    by: { id: string; display_name: string },
    at: string
  ): Entry {
    const id = this.store.nextId("entry")
    const store = this.store.storeRef(input.store_id)
    if (!store) throw new Error(`no store ${input.store_id}`)
    const items: EntryItemView[] = input.items.map((item) => {
      const lot = this.store.lotFor(
        item.variant_id,
        item.lot_code ?? null,
        item.expires_on ?? null
      )
      const codes = Array.from({ length: item.quantity }, () => {
        const code = this.store.newUnitCode()
        const received: Movement = {
          kind: "received",
          at,
          by,
          from_store: null,
          to_store: store,
          reference: { kind: "entry", id },
          reason: null,
          note: input.note?.trim() || null,
        }
        this.store.units.push({
          code,
          variantId: item.variant_id,
          lotId: lot.id,
          storeId: input.store_id,
          status: "in_stock",
          costCents: item.unit_cost_cents,
          receivedAt: at,
          history: [received],
        })
        return code
      })
      const variant = this.store.variant(item.variant_id)
      if (!variant) throw new Error(`no variant ${item.variant_id}`)
      return {
        variant: variant.ref,
        lot: this.store.lot(lot.id),
        quantity: item.quantity,
        unit_cost_cents: item.unit_cost_cents,
        // The API lists an item's codes sorted.
        unit_codes: codes.toSorted(),
      }
    })
    const entry: Entry = {
      id,
      kind: input.kind === "opening" ? "opening" : "purchase",
      store,
      created_at: at,
      created_by: by,
      note: input.note?.trim() || null,
      items,
    }
    this.store.entries.push(entry)
    this.store.entryKeys.set(input.idempotency_key, id)
    return entry
  }

  private visibleEntry(call: InventoryCall): Entry | null {
    const entry = this.store.entries.find((e) => e.id === call.params.id)
    if (!entry || !this.store.canAccess(call.me.user_id, entry.store.id))
      return null
    return entry
  }

  private listEntries(call: InventoryCall): Response {
    const storeId = call.query.get("store_id")
    const items = this.store.entries
      .filter((e) => this.store.canAccess(call.me.user_id, e.store.id))
      .filter((e) => !storeId || e.store.id === storeId)
      .toReversed()
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        store: e.store,
        created_at: e.created_at,
        created_by: e.created_by,
        note: e.note ?? null,
        item_count: e.items.length,
        unit_count: e.items.reduce((sum, item) => sum + item.quantity, 0),
      }))
    return HttpResponse.json({ items, next_cursor: null })
  }

  private entry(call: InventoryCall): Response {
    const entry = this.visibleEntry(call)
    if (!entry) return problem(404, `entry ${call.params.id} not found`)
    return HttpResponse.json(costSeenBy(call, entry))
  }

  // --- units and views

  private unit(call: InventoryCall): Response {
    const raw = decodeURIComponent(call.params.code ?? "")
    const parsed = parseUnitCode(raw)
    if (!parsed.ok) return problem(422, parsed.detail)
    const unit = this.store.units.find((u) => u.code === parsed.code)
    if (!unit || !this.store.unitVisible(call.me.user_id, unit))
      return problem(404, `unit ${parsed.code} not found`)
    const view = this.store.unitView(unit, call.today)
    return HttpResponse.json({
      ...view,
      cost_cents: shownCost(call.me, view.cost_cents ?? 0),
    })
  }

  private variantStock(call: InventoryCall): Response {
    const variantId = call.params.id ?? ""
    const variant = this.store.variant(variantId)
    if (!variant) return problem(404, `variant ${variantId} not found`)
    const stores = this.store
      .accessibleStores(call.me.user_id)
      .filter(
        (s) =>
          !s.archived ||
          this.inStock(s.id).some((u) => u.variantId === variantId)
      )
      .map((store) => {
        const units = this.inStock(store.id).filter(
          (u) => u.variantId === variantId
        )
        const lotIds = [...new Set(units.map((u) => u.lotId))]
        const lots = lotIds
          .map((lotId) => {
            const lot = this.store.lot(lotId)
            return {
              lot,
              in_stock: units.filter((u) => u.lotId === lotId).length,
              expired: lot.expires_on != null && lot.expires_on < call.today,
            }
          })
          .toSorted((a, b) =>
            byExpiry(a.lot.expires_on ?? null, b.lot.expires_on ?? null)
          )
        return {
          store: { id: store.id, name: store.name },
          sale_price_cents: this.store.effectivePrice(store.id, variantId),
          overridden: this.store.prices.has(`${store.id}:${variantId}`),
          in_stock: units.length,
          in_transit: this.headedTo(store.id).filter(
            (u) => u.variantId === variantId
          ).length,
          lots,
        }
      })
    return HttpResponse.json({ variant: variant.ref, stores })
  }

  private inStock(storeId: string): StoredUnit[] {
    return this.store.units.filter(
      (u) => u.storeId === storeId && u.status === "in_stock"
    )
  }

  /** Units of open transfers on their way to `storeId`. */
  private headedTo(storeId: string): StoredUnit[] {
    return this.store.units.filter(
      (u) => this.store.openTransferOf(u)?.toStoreId === storeId
    )
  }

  /**
   * The API's `placed`: units in stock in her stores, and units in transit
   * placed at their destination when she reaches it (never in `next_expiry`).
   */
  private placed(storeIds: readonly string[]): Placed[] {
    return storeIds.flatMap((storeId) => [
      ...this.inStock(storeId).map((unit) => ({
        unit,
        storeId,
        moving: false,
      })),
      ...this.headedTo(storeId).map((unit) => ({
        unit,
        storeId,
        moving: true,
      })),
    ])
  }

  private overview(call: InventoryCall): Response {
    const storeId = call.query.get("store_id")
    if (storeId && !this.store.canAccess(call.me.user_id, storeId))
      return problem(404, `store ${storeId} not found`)
    const storeIds = storeId
      ? [storeId]
      : this.store.accessibleStores(call.me.user_id).map((s) => s.id)
    const units = this.placed(storeIds)
    const within = call.query.get("expiring_within_days")
    const limit = within === null ? null : addDays(call.today, Number(within))
    const search = foldText(call.query.get("search")?.trim() ?? "")
    const rows = [...new Set(units.map((p) => p.unit.variantId))]
      .map((variantId) => this.overviewRow(variantId, units, limit))
      .filter((row) => row !== null)
      .filter(
        (row) => !search || foldText(rowText(row.variant)).includes(search)
      )
      .toSorted((a, b) =>
        limit === null
          ? foldText(rowText(a.variant)).localeCompare(
              foldText(rowText(b.variant)),
              "pt-BR",
              { numeric: true }
            )
          : byExpiry(a.next_expiry, b.next_expiry)
      )
    const start = Number(call.query.get("cursor") ?? "0")
    const end = start + this.pageSize
    return HttpResponse.json({
      items: rows.slice(start, end),
      next_cursor: end < rows.length ? String(end) : null,
    })
  }

  private overviewRow(
    variantId: string,
    units: readonly Placed[],
    limit: string | null
  ) {
    const mine = units.filter((p) => p.unit.variantId === variantId)
    const here = mine.filter((p) => !p.moving)
    const expiries = here
      .map((p) => this.store.lot(p.unit.lotId).expires_on)
      .filter((d): d is string => d != null)
      .toSorted()
    const next = expiries[0] ?? null
    if (limit !== null && (next === null || next > limit)) return null
    const variant = this.store.variant(variantId)
    if (!variant) return null
    const storeIds = [...new Set(mine.map((p) => p.storeId))]
    const count = (list: readonly Placed[], id: string) =>
      list.filter((p) => p.storeId === id).length
    const moving = mine.filter((p) => p.moving)
    return {
      variant: variant.ref,
      in_stock: here.length,
      in_transit: moving.length,
      next_expiry: next,
      stores: storeIds.map((id) => ({
        store_id: id,
        in_stock: count(here, id),
        in_transit: count(moving, id),
      })),
    }
  }
}

/** A unit counted for a store: in stock there, or on its way there. */
type Placed = { unit: StoredUnit; storeId: string; moving: boolean }

/** The API's `parse_entry_items` + kind + note; the 422 detail, or null. */
function entryProblem(input: z.infer<typeof entryBody>): string | null {
  const count = input.items.length
  if (count < 1 || count > 100)
    return `items must have between 1 and 100 entries, got ${count}`
  for (const [index, item] of input.items.entries()) {
    const invalid = itemProblem(item)
    if (invalid) return `items[${index}]: ${invalid}`
  }
  if (input.kind && !["purchase", "opening"].includes(input.kind))
    return `kind "${input.kind}" is unknown, expected purchase or opening`
  const note = noteOf(input.note)
  return typeof note === "object" && note !== null ? note.problem : null
}

function itemProblem(
  item: z.infer<typeof entryBody>["items"][number]
): string | null {
  if (
    !Number.isInteger(item.quantity) ||
    item.quantity < 1 ||
    item.quantity > 500
  )
    return `quantity must be between 1 and 500, got ${item.quantity}`
  if (item.unit_cost_cents < 0)
    return `unit_cost_cents must be >= 0, got ${item.unit_cost_cents}`
  if (item.lot_code != null && item.lot_code.trim() !== "") {
    const invalid = textProblem("lot_code", item.lot_code, 60)
    if (invalid) return invalid
  }
  return item.expires_on == null ? null : expiryProblem(item.expires_on)
}

function recordedFacts(entry: Entry): unknown[] {
  return [
    entry.store.id,
    entry.kind,
    entry.note ?? null,
    entry.items.map((item) => [
      item.variant.id,
      item.lot.code ?? null,
      item.lot.expires_on ?? null,
      item.quantity,
      item.unit_cost_cents,
    ]),
  ]
}

/** `recordedFacts` of the entry this request would make. */
function askedFacts(input: z.infer<typeof entryBody>): unknown[] {
  return [
    input.store_id,
    input.kind ?? "purchase",
    input.note?.trim() || null,
    input.items.map((item) => [
      item.variant_id,
      item.lot_code?.trim() || null,
      item.expires_on ?? null,
      item.quantity,
      item.unit_cost_cents,
    ]),
  ]
}

/** Expiry ascending, no expiry last. */
function byExpiry(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

function rowText(variant: {
  label?: string | null
  product: { name: string; brand?: { name: string } | null }
}): string {
  return [variant.product.name, variant.label, variant.product.brand?.name]
    .filter(Boolean)
    .join(" ")
}
