import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"

import { stillUncertain } from "./use-old-debt-draft"

describe("stillUncertain", () => {
  it.each([
    [500, false, true],
    [429, true, true],
    [403, true, true],
    [403, false, false],
    [409, true, false],
    [422, true, false],
  ])("%i after uncertain=%s: %s", (status, before, after) => {
    expect(stillUncertain(new ApiError(status, "x", null), before)).toBe(after)
  })
})
