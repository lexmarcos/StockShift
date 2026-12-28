import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import { noteOf, parseUnitCodes } from "@/testing/fake-inventory-rules"
import type {
  CountPlace,
  InventoryStore,
  StoredCount,
} from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
import { STOCK_MANAGE_MISSING } from "@/testing/fake-inventory-write-offs"
import { keyMade, keyReused, sameFacts } from "@/testing/fake-used-key"
import type {
  Count,
  CountProgress,
  CountSummary,
  UnexpectedWhy,
  UserRef,
} from "@/types/api"

// Stock counts of FakeInventoryApi, in the API's check order with its
// exact details (apps/api inventory `app/counts.rs`, `count_read.rs`,
// migration 0017): one open count per store, scans of any company unit,
// lines live while open and recorded at closing, then the decision.

const createBody = z.strictObject({
  store_id: z.string(),
  idempotency_key: z.string(),
  note: z.string().nullable().optional(),
})
const scanBody = z.strictObject({ unit_codes: z.array(z.string()) })
const closeBody = z.strictObject({
  missing: z.string(),
  bring_here: z.boolean(),
})

const PAGE_SIZE = 30

type Line = { code: string; place: CountPlace }

/** A count to seed: open in `store`, with these codes already scanned. */
export type CountFixture = {
  id: string
  store: string
  scans?: readonly string[]
  by?: UserRef
}

export class InventoryCountRoutes {
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("post", "/stock/counts", "createCount", (c) => this.create(c)),
      on("get", "/stock/counts", "counts", (c) => this.list(c)),
      on("get", "/stock/counts/:id", "count", (c) => this.show(c)),
      on("post", "/stock/counts/:id/scans", "scanCount", (c) => this.scan(c)),
      on("post", "/stock/counts/:id/close", "closeCount", (c) => this.close(c)),
    ]
  }

  seed(fixture: CountFixture, today: string): void {
    const store = this.store.stores.find((s) => s.name === fixture.store)
    if (!store)
      throw new Error(`FakeInventoryApi has no store "${fixture.store}"`)
    this.store.counts.push(
      this.newCount({
        id: fixture.id,
        key: this.store.nextId("seed-key"),
        storeId: store.id,
        note: null,
        createdAt: `${today}T09:00:00Z`,
        createdBy: fixture.by ?? { id: "seeder", display_name: "Outra pessoa" },
        scans: [...(fixture.scans ?? [])],
      })
    )
  }

  private newCount(
    header: Omit<
      StoredCount,
      "status" | "closedAt" | "closedBy" | "closing" | "lines"
    >
  ): StoredCount {
    return {
      ...header,
      status: "open",
      closedAt: null,
      closedBy: null,
      closing: null,
      lines: null,
    }
  }

  // --- open

  private create(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const input = createBody.parse(call.body)
    const note = noteOf(input.note)
    if (typeof note === "object" && note !== null)
      return problem(422, note.problem)
    const replayed = this.replay(call, input, note)
    if (replayed) return replayed
    const store = this.store.stores.find((s) => s.id === input.store_id)
    if (!store || !this.store.canAccess(call.me.user_id, store.id))
      return problem(404, `store ${input.store_id} not found`)
    if (store.archived)
      return problem(
        409,
        `store ${store.id} is archived; unarchive it before adding stock`
      )
    const blocked = this.blocked(input.idempotency_key, store)
    if (blocked) return blocked
    const count = this.newCount({
      id: this.store.nextId("count"),
      key: input.idempotency_key,
      storeId: store.id,
      note,
      createdAt: `${call.today}T10:00:00Z`,
      createdBy: { id: call.me.user_id, display_name: call.me.display_name },
      scans: [],
    })
    this.store.counts.push(count)
    return HttpResponse.json(this.view(count), { status: 201 })
  }

  /** The key's count, when the caller sees it: the request that made it → 200, another → 409. */
  private replay(
    call: InventoryCall,
    input: z.infer<typeof createBody>,
    note: string | null
  ): Response | null {
    const key = input.idempotency_key
    const used = this.store.counts.find((c) => c.key === key)
    if (!used || !this.visible(call.me.user_id, used)) return null
    const same = sameFacts([used.storeId, used.note], [input.store_id, note])
    if (!same && !this.store.ignoresOtherRequests)
      return keyMade(key, "count", used.id)
    return HttpResponse.json(this.view(used), { status: 200 })
  }

  /** The store's open count (409 naming it), a key she can't see, or nothing in the way. */
  private blocked(
    key: string,
    store: { id: string; name: string }
  ): Response | null {
    const open = this.store.counts.find(
      (c) => c.storeId === store.id && c.status === "open"
    )
    if (open)
      return problem(
        409,
        `store ${store.name} already has an open count ${open.id}; close it first`
      )
    return this.store.counts.some((c) => c.key === key) ? keyReused(key) : null
  }

  // --- read

  private visible(userId: string, count: StoredCount): boolean {
    return this.store.canAccess(userId, count.storeId)
  }

  private visibleCount(call: InventoryCall): StoredCount | Response {
    const id = call.params.id ?? ""
    const count = this.store.counts.find((c) => c.id === id)
    if (!count || !this.visible(call.me.user_id, count))
      return problem(404, `count ${id} not found`)
    return count
  }

  private list(call: InventoryCall): Response {
    const storeId = call.query.get("store_id")
    if (storeId && !this.store.canAccess(call.me.user_id, storeId))
      return problem(404, `store ${storeId} not found`)
    const status = call.query.get("status")
    const items = this.store.counts
      .filter((c) => this.visible(call.me.user_id, c))
      .filter((c) => !storeId || c.storeId === storeId)
      .filter((c) => !status || c.status === status)
      .toReversed()
      .map((c) => this.summary(c))
    const start = Number(call.query.get("cursor") ?? "0")
    const end = start + PAGE_SIZE
    return HttpResponse.json({
      items: items.slice(start, end),
      next_cursor: end < items.length ? String(end) : null,
    })
  }

  private show(call: InventoryCall): Response {
    const count = this.visibleCount(call)
    if (count instanceof Response) return count
    return HttpResponse.json(this.view(count))
  }

  /** `inventory_count_live_lines`: the store's stock (found or missing), then scans that aren't. */
  private liveLines(count: StoredCount): Line[] {
    const stock = this.store.units
      .filter((u) => u.storeId === count.storeId && u.status === "in_stock")
      .map((u): Line => ({
        code: u.code,
        place: count.scans.includes(u.code) ? "found" : "missing",
      }))
    const strays = count.scans
      .map((code) => this.store.unitByCode(code))
      .filter((u) => !(u.status === "in_stock" && u.storeId === count.storeId))
      .map((u): Line => ({
        code: u.code,
        place: u.status === "in_stock" ? "other_store" : u.status,
      }))
    return [...stock, ...strays].toSorted((a, b) =>
      a.code.localeCompare(b.code)
    )
  }

  private lines(count: StoredCount): Line[] {
    return count.lines ?? this.liveLines(count)
  }

  private summary(count: StoredCount): CountSummary {
    const store = this.store.storeRef(count.storeId)
    if (!store)
      throw new Error(`FakeInventoryApi has no store ${count.storeId}`)
    return {
      id: count.id,
      store,
      status: count.status,
      created_at: count.createdAt,
      created_by: count.createdBy,
      closed_at: count.closedAt,
      closed_by: count.closedBy,
      note: count.note,
      scanned_count: count.scans.length,
    }
  }

  private view(count: StoredCount): Count {
    const lines = this.lines(count)
    const line = (code: string) =>
      this.store.unitLine(this.store.unitByCode(code))
    return {
      ...this.summary(count),
      expected_count: lines.filter((l) => isExpected(l.place)).length,
      missing: lines
        .filter((l) => l.place === "missing")
        .map((l) => line(l.code)),
      unexpected: lines.flatMap((l) => {
        const why = whyOf(l.place)
        return why ? [{ unit: line(l.code), why }] : []
      }),
      closing: count.closing,
    }
  }

  // --- scan and close

  private scan(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const codes = parseUnitCodes(scanBody.parse(call.body).unit_codes)
    if (typeof codes === "string") return problem(422, codes)
    const count = this.visibleCount(call)
    if (count instanceof Response) return count
    if (count.status === "closed")
      return problem(409, `count ${count.id} is closed; scans are read-only`)
    const unknown = codes.find(
      (code) => !this.store.units.some((u) => u.code === code)
    )
    if (unknown) return problem(404, `unit ${unknown} not found`)
    for (const code of codes)
      if (!count.scans.includes(code)) count.scans.push(code)
    return HttpResponse.json(this.progress(count, codes))
  }

  private progress(
    count: StoredCount,
    codes: readonly string[]
  ): CountProgress {
    const lines = this.liveLines(count)
    const scanned = codes.flatMap((code) => {
      const found = lines.find((l) => l.code === code)
      if (!found) return []
      const unit = this.store.unitLine(this.store.unitByCode(code))
      const why = whyOf(found.place)
      return [{ unit, expected: why === null, why }]
    })
    return {
      scanned_count: lines.filter((l) => l.place !== "missing").length,
      expected_count: lines.filter((l) => isExpected(l.place)).length,
      missing_count: lines.filter((l) => l.place === "missing").length,
      unexpected_count: lines.filter((l) => !isExpected(l.place)).length,
      scanned,
    }
  }

  private close(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const input = closeBody.parse(call.body)
    if (input.missing !== "write_off" && input.missing !== "keep")
      return problem(
        422,
        `missing ${JSON.stringify(input.missing)} is unknown, expected write_off or keep`
      )
    const count = this.visibleCount(call)
    if (count instanceof Response) return count
    if (count.status === "closed")
      return problem(409, `count ${count.id} is already closed`)
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    count.lines = this.liveLines(count)
    count.status = "closed"
    count.closedAt = `${call.today}T19:00:00Z`
    count.closedBy = by
    count.closing = { missing: input.missing, bring_here: input.bring_here }
    if (input.bring_here) this.bringHere(count, call)
    if (input.missing === "write_off") this.writeOffMissing(count, call)
    return HttpResponse.json(this.view(count))
  }

  /** Runs as the closer: only units in stores she reaches move. */
  private bringHere(count: StoredCount, call: InventoryCall): void {
    for (const line of count.lines ?? []) {
      const unit = this.store.unitByCode(line.code)
      if (line.place !== "other_store" || unit.status !== "in_stock") continue
      if (unit.storeId === null || this.store.reservedBy(unit.code)) continue
      if (!this.store.canAccess(call.me.user_id, unit.storeId)) continue
      const from = this.store.storeRef(unit.storeId)
      unit.storeId = count.storeId
      this.store.record(unit, {
        kind: "count_adjusted",
        at: `${call.today}T19:00:00Z`,
        by: { id: call.me.user_id, display_name: call.me.display_name },
        from_store: from,
        to_store: this.store.storeRef(count.storeId),
        reference: { kind: "count", id: count.id },
      })
    }
  }

  private writeOffMissing(count: StoredCount, call: InventoryCall): void {
    for (const line of count.lines ?? []) {
      const unit = this.store.unitByCode(line.code)
      if (line.place !== "missing" || unit.status !== "in_stock") continue
      // A payment link holds it: reported, not written off (migration 0027).
      if (this.store.reservedBy(unit.code)) continue
      unit.status = "written_off"
      this.store.record(unit, {
        kind: "written_off",
        at: `${call.today}T19:00:00Z`,
        by: { id: call.me.user_id, display_name: call.me.display_name },
        from_store: this.store.storeRef(count.storeId),
        to_store: null,
        reference: { kind: "count", id: count.id },
        reason: "lost",
      })
    }
  }
}

function isExpected(place: CountPlace): boolean {
  return place === "found" || place === "missing"
}

function whyOf(place: CountPlace): UnexpectedWhy | null {
  return place === "found" || place === "missing" ? null : place
}
