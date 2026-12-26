import { describe, expect, it } from "vitest"

import {
  entryProductForm,
  entryVariation,
  isCodeRead,
  keptProductFormSchema,
} from "./entry-product-form"
import { emptyVariant, type ProductFormValues } from "./product-form"

const EAN = "0036000291452"
const UPC = "036000291452"
const OTHER = "4006381333931"

/** The values without their rows' React keys, which are made anew. */
function plain(values: ProductFormValues) {
  return {
    ...values,
    variants: values.variants.map((v) => ({ ...v, key: "" })),
  }
}

describe("entryProductForm", () => {
  it("starts as a simple product with the barcode read", () => {
    const form = entryProductForm({ code: EAN, name: "" }, null)
    expect(form).toMatchObject({ name: "", hasVariants: false })
    expect(form.variants.map((v) => v.barcodes)).toEqual([[{ value: EAN }]])
  })

  it("starts with the name searched and no barcode", () => {
    const form = entryProductForm({ code: null, name: "batom" }, null)
    expect(form.name).toBe("batom")
    expect(form.variants[0]?.barcodes).toEqual([{ value: "" }])
  })

  it("comes back whole from the device, with rows of its own keys", () => {
    const left = {
      ...entryProductForm({ code: EAN, name: "" }, null),
      name: "Batom Matte",
      description: "Longa duração.",
      tags: ["Matte"],
      hasVariants: true,
      variants: [
        { ...emptyVariant(EAN), label: "Rosa", price: "49," },
        { ...emptyVariant(), label: "Nude", netContent: "3,5" },
      ],
    }
    const kept = keptProductFormSchema.parse(JSON.parse(JSON.stringify(left)))
    const form = entryProductForm({ code: EAN, name: "" }, kept)
    expect(plain(form)).toEqual(plain(left))
    const keys = [...left.variants, ...form.variants].map((v) => v.key)
    expect(new Set(keys).size).toBe(4)
  })

  it("doesn't take the short form older versions kept", () => {
    const short = { name: "Batom", label: "", brandId: null, categoryId: null }
    expect(keptProductFormSchema.safeParse(short).success).toBe(false)
  })
})

describe("entryVariation", () => {
  const rows = [emptyVariant(OTHER), emptyVariant(EAN)]

  it("is the row with the code read, in either spelling", () => {
    expect(entryVariation(rows, UPC)).toEqual({ index: 1, byCode: true })
  })

  it("is the first when no row has it, or nothing was read", () => {
    const first = { index: 0, byCode: false }
    expect(entryVariation([emptyVariant(), emptyVariant(OTHER)], EAN)).toEqual(
      first
    )
    expect(entryVariation(rows, null)).toEqual(first)
  })
})

describe("isCodeRead", () => {
  it("tells the code read from another variation's", () => {
    expect(isCodeRead(UPC, EAN)).toBe(true)
    expect(isCodeRead(OTHER, EAN)).toBe(false)
    expect(isCodeRead(OTHER, null)).toBe(false)
  })
})
