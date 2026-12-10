import { describe, expect, it } from "vitest"
import { z } from "zod"

import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
} from "@/lib/api-client"
import { outcomeUnknown } from "@/lib/api-error-message"

function unreadableBody(): UnexpectedResponseError {
  const parsed = z.object({ id: z.string() }).safeParse({})
  if (parsed.success) throw new Error("expected the schema to refuse {}")
  return new UnexpectedResponseError("/sales", parsed.error)
}

describe("outcomeUnknown", () => {
  it("is true when the write may have happened: no answer, 5xx, unreadable body", () => {
    expect(outcomeUnknown(new NetworkError("/sales", new TypeError()))).toBe(
      true
    )
    expect(outcomeUnknown(new ApiError(502, "bad gateway", null))).toBe(true)
    expect(outcomeUnknown(unreadableBody())).toBe(true)
  })

  it("is false for a definite 4xx answer, which recorded nothing", () => {
    expect(outcomeUnknown(new ApiError(409, "conflict", null))).toBe(false)
    expect(outcomeUnknown(new ApiError(422, "invalid", null))).toBe(false)
  })
})
