import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  foldText,
  noteOf,
  parseUnitCodes,
} from "@/testing/fake-inventory-rules"
import type {
  InventoryStore,
  StoredTransfer,
  StoredUnit,
} from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
import { STOCK_MANAGE_MISSING } from "@/testing/fake-inventory-write-offs"
import { keyMade, keyReused, sameFacts } from "@/testing/fake-used-key"
import type { Transfer, TransferSummary, UserRef } from "@/types/api"

// Transfers of FakeInventoryApi, in the API's check order with its exact
// details (apps/api inventory `app/transfers.rs`, `unit_locks.rs`,
// migration 0015's triggers): the origin's people send, both sides read,
// only the destination's people receive and complete.

const createBody = z.strictObject({
  idempotency_key: z.string(),
  from_store_id: z.string(),
  to_store_id: z.string(),
  unit_codes: z.array(z.string()),
  note: z.string().nullable().optional(),
})
const receiveBody = z.strictObject({ unit_codes: z.array(z.string()) })
const completeBody = z.strictObject({
  missing: z.string().nullable().optional(),
})

const PAGE_SIZE = 30

/** A transfer to seed: units already sent from `from` to `to`. */
export type TransferFixture = {
  id: string
  from: string
  to: string
  codes: readonly string[]
  by?: UserRef
  note?: string
  /** Already received at the destination. */
  received?: readonly string[]
  /** Already completed; what happened to the rest. */
  completed?: "return" | "lost"
}

export class InventoryTransferRoutes {
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("post", "/stock/transfers", "createTransfer", (c) => this.create(c)),
      on("get", "/stock/transfers", "transfers", (c) => this.list(c)),
      on("get", "/stock/transfers/:id", "transfer", (c) => this.show(c)),
      on("post", "/stock/transfers/:id/receive", "receiveTransfer", (c) =>
        this.receive(c)
      ),
      on("post", "/stock/transfers/:id/complete", "completeTransfer", (c) =>
        this.complete(c)
      ),
      on("get", "/stock/transfer-destinations", "transferDestinations", () =>
        this.destinations()
      ),
    ]
  }

  seed(fixture: TransferFixture, today: string): void {
    const storeId = (name: string) => {
      const store = this.store.stores.find((s) => s.name === name)
      if (!store) throw new Error(`FakeInventoryApi has no store "${name}"`)
      return store.id
    }
    const transfer = this.open(
      {
        id: fixture.id,
        key: this.store.nextId("seed-key"),
        fromStoreId: storeId(fixture.from),
        toStoreId: storeId(fixture.to),
        note: fixture.note ?? null,
      },
      fixture.by ?? { id: "seeder", display_name: "Outra pessoa" },
      `${today}T13:00:00Z`
    )
    this.send(
      transfer,
      fixture.codes.map((c) => this.store.unitByCode(c))
    )
    const by = transfer.createdBy
    for (const line of transfer.lines) {
      const arrived = fixture.received?.includes(line.code) ?? false
      const settled = arrived
        ? "received"
        : fixture.completed && missingState(fixture.completed)
      if (!settled) continue
      line.state = settled
      this.settle(transfer, line.code, by, today, settled)
    }
    if (!fixture.completed) return
    transfer.status = "completed"
    transfer.completedAt = `${today}T18:00:00Z`
    transfer.completedBy = by
    transfer.missing = fixture.completed
  }

  // --- create

  private create(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const input = createBody.parse(call.body)
    if (input.from_store_id === input.to_store_id)
      return problem(
        422,
        `from_store_id and to_store_id must differ, both are ${input.from_store_id}`
      )
    const codes = parseUnitCodes(input.unit_codes)
    if (typeof codes === "string") return problem(422, codes)
    const note = noteOf(input.note)
    if (typeof note === "object" && note !== null)
      return problem(422, note.problem)
    const repeated = this.replay(call, input, codes, note)
    if (repeated) return repeated
    const stores = this.sides(call, input.from_store_id, input.to_store_id)
    if (stores instanceof Response) return stores
    const units = this.store.takeUnits(call.me.user_id, codes, {
      storeId: input.from_store_id,
      action: "transferred",
    })
    if (units instanceof Response) return units
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    const transfer = this.open(
      {
        id: this.store.nextId("transfer"),
        key: input.idempotency_key,
        fromStoreId: input.from_store_id,
        toStoreId: input.to_store_id,
        note,
      },
      by,
      `${call.today}T14:00:00Z`
    )
    this.send(transfer, units)
    return HttpResponse.json(this.view(transfer), { status: 201 })
  }

  /** Origin hers, destination any store of the company, both active (checked in id order). */
  private sides(call: InventoryCall, from: string, to: string) {
    if (!this.store.canAccess(call.me.user_id, from))
      return problem(404, `store ${from} not found`)
    if (!this.store.stores.some((s) => s.id === to))
      return problem(404, `store ${to} not found`)
    const archived = [from, to]
      .toSorted()
      .find((id) => this.store.stores.find((s) => s.id === id)?.archived)
    if (archived)
      return problem(
        409,
        `store ${archived} is archived; unarchive it before adding stock`
      )
    return null
  }

  /** The key's transfer: the request that made it → 200, another → 409. */
  private replay(
    call: InventoryCall,
    input: z.infer<typeof createBody>,
    codes: readonly string[],
    note: string | null
  ): Response | null {
    const key = input.idempotency_key
    const used = this.store.transfers.find((t) => t.key === key)
    if (!used) return null
    if (!this.visible(call.me.user_id, used)) return keyReused(key)
    const sent = used.lines.map((line) => line.code).toSorted()
    const same = sameFacts(
      [used.fromStoreId, used.toStoreId, used.note, sent],
      [input.from_store_id, input.to_store_id, note, codes.toSorted()]
    )
    if (!same && !this.store.ignoresOtherRequests)
      return keyMade(key, "transfer", used.id)
    return HttpResponse.json(this.view(used), { status: 200 })
  }

  private open(
    header: Pick<
      StoredTransfer,
      "id" | "key" | "fromStoreId" | "toStoreId" | "note"
    >,
    by: UserRef,
    at: string
  ): StoredTransfer {
    const transfer: StoredTransfer = {
      ...header,
      status: "in_transit",
      createdAt: at,
      createdBy: by,
      completedAt: null,
      completedBy: null,
      missing: null,
      lines: [],
    }
    this.store.transfers.push(transfer)
    return transfer
  }

  private send(transfer: StoredTransfer, units: readonly StoredUnit[]): void {
    for (const unit of units) {
      unit.status = "in_transit"
      unit.storeId = null
      unit.transferId = transfer.id
      transfer.lines.push({ code: unit.code, state: "in_transit" })
      this.store.record(unit, {
        kind: "transferred_out",
        at: transfer.createdAt,
        by: transfer.createdBy,
        from_store: this.store.storeRef(transfer.fromStoreId),
        to_store: this.store.storeRef(transfer.toStoreId),
        reference: { kind: "transfer", id: transfer.id },
        note: transfer.note,
      })
    }
  }

  // --- read

  private visible(userId: string, transfer: StoredTransfer): boolean {
    return (
      this.store.canAccess(userId, transfer.fromStoreId) ||
      this.store.canAccess(userId, transfer.toStoreId)
    )
  }

  private list(call: InventoryCall): Response {
    const storeId = call.query.get("store_id")
    if (storeId && !this.store.canAccess(call.me.user_id, storeId))
      return problem(404, `store ${storeId} not found`)
    const status = call.query.get("status")
    const items = this.store.transfers
      .filter((t) => this.visible(call.me.user_id, t))
      .filter((t) => !storeId || [t.fromStoreId, t.toStoreId].includes(storeId))
      .filter((t) => !status || t.status === status)
      .toReversed()
      .map((t) => this.summary(t))
    const start = Number(call.query.get("cursor") ?? "0")
    const end = start + PAGE_SIZE
    return HttpResponse.json({
      items: items.slice(start, end),
      next_cursor: end < items.length ? String(end) : null,
    })
  }

  private show(call: InventoryCall): Response {
    const transfer = this.store.transfers.find((t) => t.id === call.params.id)
    if (!transfer || !this.visible(call.me.user_id, transfer))
      return problem(404, `transfer ${call.params.id} not found`)
    return HttpResponse.json(this.view(transfer))
  }

  private destinations(): Response {
    return HttpResponse.json(
      this.store.stores
        .filter((s) => !s.archived)
        .toSorted((a, b) => foldText(a.name).localeCompare(foldText(b.name)))
        .map((s) => ({ id: s.id, name: s.name }))
    )
  }

  private summary(transfer: StoredTransfer): TransferSummary {
    const count = (state: string) =>
      transfer.lines.filter((line) => line.state === state).length
    return {
      ...this.header(transfer),
      units: {
        in_transit: count("in_transit"),
        received: count("received"),
        returned: count("returned"),
        lost: count("lost"),
      },
    }
  }

  private view(transfer: StoredTransfer): Transfer {
    const units = transfer.lines
      .toSorted((a, b) => a.code.localeCompare(b.code))
      .map((line) => ({
        ...this.store.unitLine(this.store.unitByCode(line.code)),
        state: line.state,
      }))
    return { ...this.header(transfer), units }
  }

  private header(transfer: StoredTransfer) {
    const ref = (id: string) => {
      const store = this.store.storeRef(id)
      if (!store) throw new Error(`FakeInventoryApi has no store ${id}`)
      return store
    }
    return {
      id: transfer.id,
      status: transfer.status,
      from_store: ref(transfer.fromStoreId),
      to_store: ref(transfer.toStoreId),
      created_at: transfer.createdAt,
      created_by: transfer.createdBy,
      note: transfer.note,
      completed_at: transfer.completedAt,
      completed_by: transfer.completedBy,
      missing: transfer.missing,
    }
  }

  // --- the destination's side

  /** The API's `lock_open` / `not_destination`: 404, 403 naming the destination, or the transfer. */
  private forDestination(call: InventoryCall): StoredTransfer | Response {
    const id = call.params.id ?? ""
    const transfer = this.store.transfers.find((t) => t.id === id)
    if (!transfer || !this.visible(call.me.user_id, transfer))
      return problem(404, `transfer ${id} not found`)
    if (!this.store.canAccess(call.me.user_id, transfer.toStoreId)) {
      const name = this.store.storeRef(transfer.toStoreId)?.name ?? ""
      return problem(
        403,
        `only people of the destination store ${name} can receive or complete this transfer`
      )
    }
    if (transfer.status !== "in_transit")
      return problem(409, `transfer ${id} is already completed`)
    return transfer
  }

  private receive(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const codes = parseUnitCodes(receiveBody.parse(call.body).unit_codes)
    if (typeof codes === "string") return problem(422, codes)
    const transfer = this.forDestination(call)
    if (transfer instanceof Response) return transfer
    const outside = codes.find(
      (code) => !transfer.lines.some((line) => line.code === code)
    )
    if (outside)
      return problem(
        409,
        `unit ${outside} can't be received: it is not part of this transfer`
      )
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    for (const line of transfer.lines) {
      if (!codes.includes(line.code) || line.state !== "in_transit") continue
      line.state = "received"
      this.settle(transfer, line.code, by, call.today, "received")
    }
    return HttpResponse.json(this.view(transfer))
  }

  private complete(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const { missing = null } = completeBody.parse(call.body)
    if (missing !== null && missing !== "return" && missing !== "lost")
      return problem(
        422,
        `missing ${JSON.stringify(missing)} is unknown, expected return or lost`
      )
    const transfer = this.forDestination(call)
    if (transfer instanceof Response) return transfer
    const left = transfer.lines.filter((line) => line.state === "in_transit")
    if (left.length > 0 && missing === null)
      return problem(
        422,
        `transfer ${transfer.id} still has units in transit: say whether they return or are lost`
      )
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    for (const line of left) {
      line.state = missingState(missing ?? "return")
      this.settle(transfer, line.code, by, call.today, line.state)
    }
    transfer.status = "completed"
    transfer.completedAt = `${call.today}T18:00:00Z`
    transfer.completedBy = by
    transfer.missing = missing
    return HttpResponse.json(this.view(transfer))
  }

  /** A unit leaves transit: received at the destination, back at the origin, or lost there. */
  private settle(
    transfer: StoredTransfer,
    code: string,
    by: UserRef,
    today: string,
    state: "received" | "returned" | "lost"
  ): void {
    const unit = this.store.unitByCode(code)
    const origin = this.store.storeRef(transfer.fromStoreId)
    const place =
      state === "received" ? transfer.toStoreId : transfer.fromStoreId
    unit.storeId = place
    unit.status = state === "lost" ? "written_off" : "in_stock"
    this.store.record(unit, {
      kind: MOVEMENT_KIND[state],
      at: `${today}T17:00:00Z`,
      by,
      from_store: origin,
      to_store: state === "lost" ? null : this.store.storeRef(place),
      reference: { kind: "transfer", id: transfer.id },
      reason: state === "lost" ? "lost" : null,
      // The trigger carries the transfer's note on send, receive and return.
      note: state === "lost" ? null : transfer.note,
    })
  }
}

const MOVEMENT_KIND = {
  received: "transferred_in",
  returned: "transfer_returned",
  lost: "written_off",
} as const

/** What a completion makes of a line still in transit. */
function missingState(missing: "return" | "lost"): "returned" | "lost" {
  return missing === "lost" ? "lost" : "returned"
}
