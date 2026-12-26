import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"

import { takenBarcode } from "./describe-catalog-error"

describe("a barcode another product took", () => {
  it("is read from the save's 409 only", () => {
    const taken = new ApiError(
      409,
      'barcode 036000291452 already belongs to product "Kaiak" (p-1)',
      null
    )
    expect(takenBarcode(taken)).toBe("036000291452")
    expect(
      takenBarcode(new ApiError(409, "another active variant has label", null))
    ).toBeNull()
    expect(
      takenBarcode(new ApiError(422, 'barcode "1" is invalid: length', null))
    ).toBeNull()
    expect(takenBarcode(new Error("offline"))).toBeNull()
  })
})
