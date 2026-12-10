import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  addDays,
  expiryProblem,
  foldText,
  parseUnitCode,
  textProblem,
  WRITE_OFF_REASONS,
} from "@/testing/fake-inventory-rules"
import type { InventoryStore, StoredUnit } from "@/testing/fake-inventory-store"
import type {
  InventoryCall,
  InventoryRoute,
} from "@/testing/fake-inventory-types"
import type { Entry, EntryItemView, Movement } from "@/types/api"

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

// Why a unit can't be written off (apps/api inventory domain status.rs).
const STATUS_CONFLICT: Partial<Record<StoredUnit["status"], string>> = {
  sold: "already sold",
  written_off: "already written off",
  in_transit: "in transit between stores",
}

const STOCK_MANAGE_MISSING = "missing permission stock.manage"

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
      return problem(403, STOCK_MANAGE_MISSING)
    const input = entryBody.parse(call.body)
    const invalid = entryProblem(input)
    if (invalid) return problem(422, invalid)
    const store = this.store.stores.find((s) => s.id === input.store_id)
    if (!store || !this.store.canAccess(call.me.user_id, store.id))
      return problem(404, `store ${input.store_id} not found`)
    const unknown = input.items.find((i) => !this.store.variant(i.variant_id))
    if (unknown) return problem(404, `variant ${unknown.variant_id} not found`)
    // A used key answers with its entry, whatever this body says.
    const repeated = this.store.entryKeys.get(input.idempotency_key)
    if (repeated) {
      const entry = this.store.entries.find((e) => e.id === repeated)
      if (entry && this.store.canAccess(call.me.user_id, entry.store.id))
        return HttpResponse.json(entry, { status: 200 })
      return problem(409, keyReused(input.idempotency_key))
    }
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
    return HttpResponse.json(entry, { status: 201 })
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
          // No transfers in the fake yet: nothing is ever on its way.
          in_transit: 0,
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
      .filter((d): d is string => d != null)
      .toSorted()
    const next = expiries[0] ?? null
    if (limit !== null && (next === null || next > limit)) return null
    const variant = this.store.variant(variantId)
    if (!variant) return null
    const storeIds = [...new Set(mine.map((u) => u.storeId ?? ""))]
    return {
      variant: variant.ref,
      in_stock: mine.length,
      in_transit: 0,
      next_expiry: next,
      stores: storeIds.map((id) => ({
        store_id: id,
        in_stock: mine.filter((u) => u.storeId === id).length,
        in_transit: 0,
      })),
    }
  }

  // --- write-offs

  private writeOff(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const input = writeOffBody.parse(call.body)
    const request = writeOffRequest(input)
    if (typeof request === "string") return problem(422, request)
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    const repeated = this.store.writeOffKeys.get(input.idempotency_key)
    if (repeated) return HttpResponse.json(repeated, { status: 200 })
    const units = this.unitsToWriteOff(call, request.codes, input.store_id)
    if (units instanceof Response) return units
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
        reason: request.reason,
        note: request.note,
      })
    }
    const answer = {
      id,
      reason: request.reason,
      units: units.map((u) => ({ code: u.code })),
    }
    this.store.writeOffKeys.set(input.idempotency_key, answer)
    return HttpResponse.json(answer, { status: 201 })
  }

  /** The units, or the API's 404 (first unknown code) / 409 (first by code). */
  private unitsToWriteOff(
    call: InventoryCall,
    codes: string[],
    storeId: string
  ): StoredUnit[] | Response {
    const units: StoredUnit[] = []
    for (const code of codes) {
      const unit = this.store.units.find((u) => u.code === code)
      const visible =
        unit?.storeId != null &&
        this.store.canAccess(call.me.user_id, unit.storeId)
      if (!unit || !visible) return problem(404, `unit ${code} not found`)
      units.push(unit)
    }
    for (const unit of units.toSorted((a, b) => a.code.localeCompare(b.code))) {
      const why =
        STATUS_CONFLICT[unit.status] ??
        (unit.storeId === storeId ? null : "in another store")
      if (why)
        return problem(409, `unit ${unit.code} can't be written off: ${why}`)
    }
    return units
  }
}

type WriteOffRequest = {
  codes: string[]
  reason: (typeof WRITE_OFF_REASONS)[number]
  note: string | null
}

/** The API's `parse_write_off`, in its order; the 422 detail otherwise. */
function writeOffRequest(
  input: z.infer<typeof writeOffBody>
): WriteOffRequest | string {
  const count = input.unit_codes.length
  if (count < 1 || count > 200)
    return `unit_codes must have between 1 and 200 codes, got ${count}`
  const codes: string[] = []
  for (const raw of input.unit_codes) {
    const parsed = parseUnitCode(raw)
    if (!parsed.ok) return parsed.detail
    if (codes.includes(parsed.code))
      return `unit code ${parsed.code} is listed more than once`
    codes.push(parsed.code)
  }
  const reason = WRITE_OFF_REASONS.find((r) => r === input.reason)
  if (!reason)
    return `reason ${JSON.stringify(input.reason)} is unknown, expected damaged, expired, gift, own_use, lost or other`
  const note = noteOf(input.note)
  if (typeof note === "object" && note !== null) return note.problem
  if (reason === "other" && note === null)
    return 'reason "other" needs a note saying what happened'
  return { codes, reason, note }
}

/** A document note: blank = none, at most 500 characters. */
function noteOf(
  raw: string | null | undefined
): string | null | { problem: string } {
  if (raw == null || raw.trim() === "") return null
  const invalid = textProblem("note", raw, 500)
  return invalid ? { problem: invalid } : raw.trim()
}

/** The API's `parse_entry_items` + note; the 422 detail, or null. */
function entryProblem(input: z.infer<typeof entryBody>): string | null {
  const count = input.items.length
  if (count < 1 || count > 100)
    return `items must have between 1 and 100 entries, got ${count}`
  for (const [index, item] of input.items.entries()) {
    const invalid = itemProblem(item)
    if (invalid) return `items[${index}]: ${invalid}`
  }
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

function keyReused(key: string): string {
  return `idempotency key ${key} was already used by another request`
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
