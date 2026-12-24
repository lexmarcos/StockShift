import { describe, expect, it } from "vitest"

import type { Product, Variant } from "@/types/api"

import {
  createProductRequest,
  emptyProductForm,
  productFormSchema,
  productFormValues,
  type ProductFormValues,
} from "./product-form"

function form(change: (values: ProductFormValues) => void): ProductFormValues {
  const values = emptyProductForm()
  values.name = "Kaiak"
  values.variants[0].price = "39,90"
  change(values)
  return values
}

function issues(values: ProductFormValues): Array<[string, string]> {
  const result = productFormSchema.safeParse(values)
  if (result.success) return []
  return result.error.issues.map((issue) => [
    issue.path.join("."),
    issue.message,
  ])
}

describe("productFormSchema", () => {
  it("accepts a simple product with just a name and a price", () => {
    expect(issues(form(() => undefined))).toEqual([])
  })

  it("ignores empty barcode rows but checks the filled ones", () => {
    const values = form((v) => {
      v.variants[0].barcodes = [{ value: "" }, { value: "4006381333932" }]
    })
    expect(issues(values)).toEqual([
      [
        "variants.0.barcodes.1.value",
        "Este código de barras não confere. Confira os números na embalagem.",
      ],
    ])
  })

  it("refuses the same barcode twice in one product", () => {
    const values = form((v) => {
      v.hasVariants = true
      v.variants[0].label = "25 ml"
      v.variants[0].barcodes = [{ value: "7891000315507" }]
      v.variants.push({
        key: "k",
        label: "100 ml",
        price: "10",
        netContent: "",
        netContentUnit: "g",
        barcodes: [{ value: "7891000-315507" }],
      })
    })
    expect(issues(values)).toEqual([
      [
        "variants.1.barcodes.0.value",
        "Este código já está em outra linha deste produto.",
      ],
    ])
  })

  it("accepts the API's limits: 100.000 ml and 60-character labels", () => {
    const values = form((v) => {
      v.hasVariants = true
      v.variants[0].netContent = "100.000"
      v.variants[0].netContentUnit = "ml"
      v.variants[0].label = "x".repeat(60)
    })
    expect(issues(values)).toEqual([])
    const tooLong = form((v) => {
      v.hasVariants = true
      v.variants[0].label = "x".repeat(61)
    })
    expect(issues(tooLong)).toEqual([
      ["variants.0.label", "Use até 60 caracteres."],
    ])
  })

  it("takes a UPC-A and its 13-digit EAN spelling as the same barcode", () => {
    const values = form((v) => {
      v.variants[0].barcodes = [
        { value: "036000291452" },
        { value: "0036000291452" },
      ]
    })
    expect(issues(values)).toEqual([
      [
        "variants.0.barcodes.1.value",
        "Este código já está em outra linha deste produto.",
      ],
    ])
  })

  it("needs a distinct name on every variation, not on a simple product", () => {
    expect(issues(form((v) => (v.variants[0].label = "")))).toEqual([])
    const values = form((v) => {
      v.hasVariants = true
      v.variants[0].label = ""
    })
    expect(issues(values)).toEqual([
      ["variants.0.label", "Dê um nome à variação, como 100 ml."],
    ])
  })

  it.each(["0", "0,0", "3,25", "100000,1", "1000000", "abc", "3,", "-1"])(
    "refuses the net content %s",
    (amount) => {
      const values = form((v) => (v.variants[0].netContent = amount))
      expect(issues(values)).toEqual([
        [
          "variants.0.netContent",
          "Informe até uma casa decimal, de 0,1 a 100.000.",
        ],
      ])
    }
  )

  it.each(["", "0,1", "3,5", "3.5", "100", "100.000", "100000"])(
    "accepts the net content %s",
    (amount) => {
      expect(issues(form((v) => (v.variants[0].netContent = amount)))).toEqual(
        []
      )
    }
  )
})

describe("createProductRequest", () => {
  it("turns text into cents, tenths and clean barcodes; no label without variations", () => {
    const values = form((v) => {
      v.name = " Kaiak "
      v.variants[0].label = "sobra de antes"
      v.variants[0].price = "1.234,5"
      v.variants[0].netContent = "3,5"
      v.variants[0].barcodes = [{ value: " 7891000315507 " }, { value: "" }]
    })
    expect(createProductRequest(values)).toEqual({
      name: "Kaiak",
      description: null,
      brand_id: null,
      category_id: null,
      tags: [],
      variants: [
        {
          label: null,
          sale_price_cents: 123450,
          net_content: { amount_tenths: 35, unit: "g" },
          barcodes: ["7891000315507"],
        },
      ],
    })
  })
})

describe("variantInput net content", () => {
  it("sends the chosen unit with the tenths, and null when empty", () => {
    const ml = form((v) => {
      v.variants[0].netContent = "7,5"
      v.variants[0].netContentUnit = "ml"
    })
    expect(createProductRequest(ml).variants[0]?.net_content).toEqual({
      amount_tenths: 75,
      unit: "ml",
    })
    const none = form((v) => (v.variants[0].netContentUnit = "ml"))
    expect(createProductRequest(none).variants[0]?.net_content).toBeNull()
  })
})

const variant = (net_content: Variant["net_content"]): Variant => ({
  id: "v-1",
  label: null,
  net_content,
  sale_price_cents: 100,
  barcodes: [],
  archived: false,
})
const product = (v: Variant): Product => ({
  id: "p-1",
  name: "Batom",
  description: null,
  brand: null,
  category: null,
  tags: [],
  photos: [],
  variants: [v],
  archived: false,
  created_at: "2026-12-24T12:00:00Z",
  updated_at: "2026-12-24T12:00:00Z",
})

describe("productFormValues net content", () => {
  it("shows a stored value as typed text and its unit; g when there is none", () => {
    const stored = productFormValues(
      product(variant({ amount_tenths: 1_000_000, unit: "ml" }))
    ).variants[0]
    expect([stored?.netContent, stored?.netContentUnit]).toEqual([
      "100000",
      "ml",
    ])
    const decimal = productFormValues(
      product(variant({ amount_tenths: 35, unit: "g" }))
    ).variants[0]
    expect(decimal?.netContent).toBe("3,5")
    const none = productFormValues(product(variant(null))).variants[0]
    expect([none?.netContent, none?.netContentUnit]).toEqual(["", "g"])
  })
})
