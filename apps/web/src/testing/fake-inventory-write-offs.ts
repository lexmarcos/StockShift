import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { problem } from "@/testing/fake-http"
import {
  noteOf,
  parseUnitCodes,
  WRITE_OFF_REASONS,
} from "@/testing/fake-inventory-rules"
import type { InventoryStore } from "@/testing/fake-inventory-store"
import type { InventoryCall, On } from "@/testing/fake-inventory-types"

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
    if (!this.store.canAccess(call.me.user_id, input.store_id))
      return problem(404, `store ${input.store_id} not found`)
    const repeated = this.store.writeOffKeys.get(input.idempotency_key)
    if (repeated) return HttpResponse.json(repeated, { status: 200 })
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
    const answer = {
      id,
      reason: request.reason,
      units: units.map((u) => ({ code: u.code })),
    }
    this.store.writeOffKeys.set(input.idempotency_key, answer)
    return HttpResponse.json(answer, { status: 201 })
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
