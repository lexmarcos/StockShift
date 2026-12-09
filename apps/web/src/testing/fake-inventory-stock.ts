import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import type { Entry, EntryItem, Movement } from "@/features/inventory/types"
import { problem } from "@/testing/fake-http"
import {
  addDays,
  foldText,
  parseUnitCode,
  WRITE_OFF_REASONS,
} from "@/testing/fake-inventory-rules"
import type { InventoryStore, StoredUnit } from "@/testing/fake-inventory-store"
import type {
  InventoryCall,
  InventoryRoute,
} from "@/testing/fake-inventory-types"

// Entries, units, stock views and write-offs of FakeInventoryApi.

type On = (
  method: "get" | "post",
  path: string,
  route: InventoryRoute,
  answer: (call: InventoryCall) => Response
) => HttpHandler

/** Units for a test: received in `store` through an entry like any other. */
export type StockFixture = {
  store: string
  variantId: string
  quantity: number
  costCents?: number
  lotCode?: string | null
  expiresOn?: string | null
}

const entryBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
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

const writeOffBody = z.strictObject({
  idempotency_key: z.string(),
  store_id: z.string(),
  unit_codes: z.array(z.string()),
  reason: z.string(),
  note: z.string().nullable().optional(),
})

const OVERVIEW_PAGE_SIZE = 30

const STATUS_CONFLICT: Partial<Record<StoredUnit["status"], string>> = {
  sold: "is already sold",
  written_off: "is already written off",
  in_transit: "is in transit",
}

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
      on("post", "/stock/write-offs", "writeOff", (c) => this.writeOff(c)),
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
      return problem(403, "missing permission: stock.manage")
    const input = entryBody.parse(call.body)
    const repeated = this.store.entryKeys.get(input.idempotency_key)
    if (repeated) {
      const entry = this.store.entries.find((e) => e.id === repeated)
      return HttpResponse.json(entry, { status: 200 })
    }
    const store = this.store.stores.find((s) => s.id === input.store_id)
    if (!store || !this.store.canAccess(call.me.user_id, store.id))
      return problem(404, `store ${input.store_id} not found`)
    if (store.archived) return problem(409, `store ${store.id} is archived`)
    const invalid = this.entryProblem(input)
    if (invalid) return invalid
    const entry = this.record(
      input,
      { id: call.me.user_id, display_name: call.me.display_name },
      `${call.today}T15:00:00Z`
    )
    return HttpResponse.json(entry, { status: 201 })
  }

  private entryProblem(input: z.infer<typeof entryBody>): Response | null {
    const count = input.items.length
    if (count < 1 || count > 100)
      return problem(422, `items: expected 1 to 100 items, got ${count}`)
    for (const item of input.items) {
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 500
      )
        return problem(422, `quantity must be 1 to 500, got ${item.quantity}`)
      if (!Number.isInteger(item.unit_cost_cents) || item.unit_cost_cents < 0)
        return problem(
          422,
          `unit_cost_cents must be >= 0, got ${item.unit_cost_cents}`
        )
      if (!this.store.variant(item.variant_id))
        return problem(404, `variant ${item.variant_id} not found`)
    }
    return null
  }

  private record(
    input: z.infer<typeof entryBody>,
    by: { id: string; display_name: string },
    at: string
  ): Entry {
    const id = this.store.nextId("entry")
    const store = this.store.storeRef(input.store_id)
    if (!store) throw new Error(`no store ${input.store_id}`)
    const items: EntryItem[] = input.items.map((item) => {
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
          note: null,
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
        unit_codes: codes,
      }
    })
    const entry: Entry = {
      id,
      store,
      created_at: at,
      created_by: by,
      note: input.note ?? null,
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
        store: e.store,
        created_at: e.created_at,
        created_by: e.created_by,
        unit_count: e.items.reduce((sum, item) => sum + item.quantity, 0),
      }))
    return HttpResponse.json({ items, next_cursor: null })
  }

  private entry(call: InventoryCall): Response {
    const entry = this.visibleEntry(call)
    if (!entry) return problem(404, `entry ${call.params.id} not found`)
    return HttpResponse.json(entry)
  }

  // --- units and views

  private unit(call: InventoryCall): Response {
    const raw = decodeURIComponent(call.params.code ?? "")
    const parsed = parseUnitCode(raw)
    if (!parsed.ok) return problem(422, parsed.detail)
    const unit = this.store.units.find((u) => u.code === parsed.code)
    const visible =
      unit?.storeId != null &&
      this.store.canAccess(call.me.user_id, unit.storeId)
    if (!unit || !visible) return problem(404, `unit ${parsed.code} not found`)
    return HttpResponse.json(this.store.unitView(unit, call.today))
  }

  private variantStock(call: InventoryCall): Response {
    const variantId = call.params.id ?? ""
    const variant = this.store.variant(variantId)
    if (!variant) return problem(404, `variant ${variantId} not found`)
    const stores = this.store
      .accessibleStores(call.me.user_id)
      .filter((s) => !s.archived)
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
              expired: lot.expires_on !== null && lot.expires_on < call.today,
            }
          })
          .toSorted((a, b) => byExpiry(a.lot.expires_on, b.lot.expires_on))
        return {
          store: { id: store.id, name: store.name },
          sale_price_cents: this.store.effectivePrice(store.id, variantId),
          overridden: this.store.prices.has(`${store.id}:${variantId}`),
          in_stock: units.length,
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

  private overview(call: InventoryCall): Response {
    const storeId = call.query.get("store_id")
    if (storeId && !this.store.canAccess(call.me.user_id, storeId))
      return problem(404, `store ${storeId} not found`)
    const storeIds = storeId
      ? [storeId]
      : this.store.accessibleStores(call.me.user_id).map((s) => s.id)
    const units = storeIds.flatMap((id) => this.inStock(id))
    const within = call.query.get("expiring_within_days")
    const limit = within === null ? null : addDays(call.today, Number(within))
    const search = foldText(call.query.get("search")?.trim() ?? "")
    const rows = [...new Set(units.map((u) => u.variantId))]
      .map((variantId) => this.overviewRow(variantId, units, limit))
      .filter((row) => row !== null)
      .filter(
        (row) => !search || foldText(rowText(row.variant)).includes(search)
      )
      .toSorted((a, b) =>
        limit === null
          ? foldText(rowText(a.variant)).localeCompare(
              foldText(rowText(b.variant))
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
    units: StoredUnit[],
    limit: string | null
  ) {
    const mine = units.filter((u) => u.variantId === variantId)
    const expiries = mine
      .map((u) => this.store.lot(u.lotId).expires_on)
      .filter((d): d is string => d !== null)
      .toSorted()
    const next = expiries[0] ?? null
    if (limit !== null && (next === null || next > limit)) return null
    const variant = this.store.variant(variantId)
    if (!variant) return null
    const storeIds = [...new Set(mine.map((u) => u.storeId ?? ""))]
    return {
      variant: variant.ref,
      in_stock: mine.length,
      next_expiry: next,
      stores: storeIds.map((id) => ({
        store_id: id,
        in_stock: mine.filter((u) => u.storeId === id).length,
      })),
    }
  }

  // --- write-offs

  private writeOff(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, "missing permission: stock.manage")
    const input = writeOffBody.parse(call.body)
    const repeated = this.store.writeOffKeys.get(input.idempotency_key)
    if (repeated) return HttpResponse.json(repeated, { status: 200 })
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    const invalid = writeOffProblem(input)
    if (invalid) return invalid
    const units: StoredUnit[] = []
    for (const raw of input.unit_codes) {
      const parsed = parseUnitCode(raw)
      if (!parsed.ok) return problem(422, parsed.detail)
      const unit = this.store.units.find((u) => u.code === parsed.code)
      if (!unit) return problem(404, `unit ${parsed.code} not found`)
      const status = STATUS_CONFLICT[unit.status]
      if (status) return problem(409, `unit ${unit.code} ${status}`)
      if (unit.storeId !== input.store_id)
        return problem(409, `unit ${unit.code} is in another store`)
      units.push(unit)
    }
    const id = this.store.nextId("write-off")
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    for (const unit of units) {
      unit.status = "written_off"
      unit.history.push({
        kind: "written_off",
        at: `${call.today}T16:00:00Z`,
        by,
        from_store: this.store.storeRef(unit.storeId),
        to_store: null,
        reference: { kind: "write_off", id },
        note: input.note ?? null,
      })
    }
    const answer = {
      id,
      reason: input.reason,
      units: units.map((u) => ({ code: u.code })),
    }
    this.store.writeOffKeys.set(input.idempotency_key, answer)
    return HttpResponse.json(answer, { status: 201 })
  }
}

function writeOffProblem(input: z.infer<typeof writeOffBody>): Response | null {
  const count = input.unit_codes.length
  if (count < 1 || count > 200)
    return problem(422, `unit_codes: expected 1 to 200 codes, got ${count}`)
  if (!(WRITE_OFF_REASONS as readonly string[]).includes(input.reason))
    return problem(
      422,
      `reason "${input.reason}" is not one of ${WRITE_OFF_REASONS.join(", ")}`
    )
  if (input.reason === "other" && !input.note?.trim())
    return problem(422, "a note is required when the reason is other")
  return null
}

/** Expiry ascending, no expiry last. */
function byExpiry(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

function rowText(variant: {
  label: string | null
  product: { name: string; brand: { name: string } | null }
}): string {
  return [variant.product.name, variant.label, variant.product.brand?.name]
    .filter(Boolean)
    .join(" ")
}
