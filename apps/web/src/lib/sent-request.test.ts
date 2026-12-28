import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/lib/api-client"
import {
  earlierRecordId,
  keyUsed,
  mayBeRecorded,
  OtherRecordAnswered,
} from "@/lib/sent-request"

const USED = "idempotency key k-1 was already used by another request"

function refused(status: number, detail = "x"): ApiError {
  return new ApiError(status, detail, null)
}

describe("what an answer says about what was sent", () => {
  it("may be recorded with no answer, and after a retry refused before the key was read", () => {
    expect(mayBeRecorded(new NetworkError("/x", null), false)).toBe(true)
    expect(mayBeRecorded(refused(503), false)).toBe(true)
    expect(mayBeRecorded(refused(409), true)).toBe(false)
    for (const status of [401, 403, 408, 429]) {
      expect(mayBeRecorded(refused(status), true)).toBe(true)
      expect(mayBeRecorded(refused(status), false)).toBe(false)
    }
  })

  it("names the record the key had made, whoever told", () => {
    const named = refused(409, `${USED}, which made old debt d-1`)
    expect(earlierRecordId(named, "old debt")).toBe("d-1")
    expect(earlierRecordId(named, "entry")).toBeNull()
    const answered = new OtherRecordAnswered("entry", "e-1")
    expect(earlierRecordId(answered, "entry")).toBe("e-1")
    expect(earlierRecordId(answered, "transfer")).toBeNull()
    expect(keyUsed(named) && keyUsed(answered)).toBe(true)
  })

  it("names none for a record she can't see, or another refusal", () => {
    expect(keyUsed(refused(409, USED))).toBe(true)
    expect(earlierRecordId(refused(409, USED), "entry")).toBeNull()
    expect(keyUsed(refused(409, "store s is archived"))).toBe(false)
    expect(keyUsed(refused(422, USED))).toBe(false)
  })
})
