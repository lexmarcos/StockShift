import { describe, expect, it } from "vitest"

import type { Variant } from "@/types/api"

import { registeredVariant } from "./return-to-entry"

function variant(id: string, barcodes: string[], archived = false): Variant {
  return { id, label: id, barcodes, archived, sale_price_cents: 100 }
}

describe("registeredVariant", () => {
  it("picks the variant with the code, a UPC-A matching its EAN-13 spelling", () => {
    const product = {
      variants: [
        variant("25 ml", ["7891000315507"]),
        variant("100 ml", ["0036000291452"]),
      ],
    }
    expect(registeredVariant(product, "036000291452")?.id).toBe("100 ml")
    expect(registeredVariant(product, "7891000315507")?.id).toBe("25 ml")
  })

  it("ignores archived variants and a code she took off the product", () => {
    const product = {
      variants: [variant("old", ["7891000315507"], true), variant("new", [])],
    }
    expect(registeredVariant(product, "7891000315507")).toBeNull()
  })

  it("without a code, takes the only active variant, and none when there are several", () => {
    expect(
      registeredVariant(
        { variants: [variant("a", []), variant("b", [], true)] },
        null
      )?.id
    ).toBe("a")
    expect(
      registeredVariant(
        { variants: [variant("a", []), variant("b", [])] },
        null
      )
    ).toBeNull()
  })
})
