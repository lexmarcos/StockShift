import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api-client"
import type { PhotoReading } from "@/types/api"

import { takenBarcode } from "./describe-catalog-error"
import { ENTRY_PRODUCT_FIELDS, entryProductForm } from "./entry-product-form"
import { fillFromReading, hasEmptyReadableField } from "./photo-reading-fill"

const READING: PhotoReading = {
  name: "Essencial Duo",
  label: "100 ml",
  brand_id: "brand-1",
  brand_on_label: null,
  category_id: "cat-1",
  tag_ids: ["tag-1"],
  description: "Deo parfum masculino.",
  barcode: "7891000315507",
  uncertain: ["label"],
}
const TAGS = new Map([["tag-1", "Amadeirado"]])
const ONLY = new Set(ENTRY_PRODUCT_FIELDS)

describe("a photo reading kept to a page's fields", () => {
  it("never fills description, características or the barcode", () => {
    const fill = fillFromReading(entryProductForm(null), READING, TAGS, ONLY)
    expect(fill).toEqual({
      name: "Essencial Duo",
      brandId: "brand-1",
      categoryId: "cat-1",
      label: "100 ml",
      hints: {
        name: "read",
        brandId: "read",
        categoryId: "read",
        label: "uncertain",
      },
      brandOnLabel: null,
    })
  })

  it("reads nothing more once the page's fields are filled", () => {
    const filled = entryProductForm(null, {
      name: "Kaiak",
      label: "50 ml",
      brandId: "b",
      categoryId: "c",
    })
    expect(hasEmptyReadableField(filled, ONLY)).toBe(false)
    expect(hasEmptyReadableField(filled)).toBe(true)
  })
})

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
