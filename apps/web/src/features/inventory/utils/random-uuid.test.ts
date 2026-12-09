import { describe, expect, it } from "vitest"

import { randomUuid } from "./random-uuid"

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe("randomUuid", () => {
  it("makes a version 4 UUID from the random bytes", () => {
    expect(randomUuid((bytes) => bytes.fill(0xff))).toBe(
      "ffffffff-ffff-4fff-bfff-ffffffffffff"
    )
    expect(randomUuid((bytes) => bytes.fill(0))).toBe(
      "00000000-0000-4000-8000-000000000000"
    )
  })

  it("differs every time with the browser's generator", () => {
    const ids = new Set(Array.from({ length: 50 }, () => randomUuid()))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(UUID_V4)
  })
})
