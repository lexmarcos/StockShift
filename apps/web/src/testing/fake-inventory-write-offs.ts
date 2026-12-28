import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  noteOf,
  parseUnitCodes,
  WRITE_OFF_REASONS,
} from "@/testing/fake-inventory-rules"
import type {
  InventoryStore,
  StoredWriteOff,
} from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"
import { keyMade, keyReused, sameFacts } from "@/testing/fake-used-key"

// People's write-offs of FakeInventoryApi (`POST /stock/write-offs`).

const writeOffBody = z.strictObject({
  idempotency_key: z.string(),
  store_id: z.string(),
  unit_codes: z.array(z.string()),
  reason: z.string(),
  note: z.string().nullable().optional(),
})

export const STOCK_MANAGE_MISSING = "missing permission stock.manage"

export class InventoryWriteOffRoutes {
  private readonly store: InventoryStore

  constructor(store: InventoryStore) {
    this.store = store
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("post", "/stock/write-offs", "writeOff", (c) => this.writeOff(c)),
    ]
  }

  private writeOff(call: InventoryCall): Response {
    if (!call.me.permissions.includes("stock.manage"))
      return problem(403, STOCK_MANAGE_MISSING)
    const input = writeOffBody.parse(call.body)
    const request = writeOffRequest(input)
    if (typeof request === "string") return problem(422, request)
    const replayed = this.replay(call, input, request)
    if (replayed) return replayed
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    const units = this.store.takeUnits(call.me.user_id, request.codes, {
      storeId: input.store_id,
      action: "written off",
    })
    if (units instanceof Response) return units
    const id = this.store.nextId("write-off")
    const by = { id: call.me.user_id, display_name: call.me.display_name }
    for (const unit of units) {
      unit.status = "written_off"
      this.store.record(unit, {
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
    const writeOff: StoredWriteOff = {
      id,
      key: input.idempotency_key,
      storeId: input.store_id,
      reason: request.reason,
      note: request.note,
      codes: units.map((u) => u.code),
    }
    this.store.writeOffs.push(writeOff)
    return HttpResponse.json(view(writeOff), { status: 201 })
  }

  /** The key's write-off: the request that made it → 200, another → 409. */
  private replay(
    call: InventoryCall,
    input: z.infer<typeof writeOffBody>,
    request: WriteOffRequest
  ): Response | null {
    const key = input.idempotency_key
    const used = this.store.writeOffs.find((w) => w.key === key)
    if (!used) return null
    if (!this.store.canAccess(call.me.user_id, used.storeId))
      return keyReused(key)
    const same = sameFacts(
      [used.storeId, used.reason, used.note, used.codes.toSorted()],
      [input.store_id, request.reason, request.note, request.codes.toSorted()]
    )
    if (!same && !this.store.ignoresOtherRequests)
      return keyMade(key, "write-off", used.id)
    return HttpResponse.json(view(used), { status: 200 })
  }
}

function view(writeOff: StoredWriteOff) {
  return {
    id: writeOff.id,
    reason: writeOff.reason,
    units: writeOff.codes.map((code) => ({ code })),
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
  const codes = parseUnitCodes(input.unit_codes)
  if (typeof codes === "string") return codes
  const reason = WRITE_OFF_REASONS.find((r) => r === input.reason)
  if (!reason)
    return `reason ${JSON.stringify(input.reason)} is unknown, expected damaged, expired, gift, own_use, lost or other`
  const note = noteOf(input.note)
  if (typeof note === "object" && note !== null) return note.problem
  if (reason === "other" && note === null)
    return 'reason "other" needs a note saying what happened'
  return { codes, reason, note }
}
