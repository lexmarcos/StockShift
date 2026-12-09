import { describe, expect, it } from "vitest"

import {
  createProductRequest,
  emptyProductForm,
  productFormSchema,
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
        weight: "",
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

  it("accepts the API's limits: 1,000,000 g and 60-character labels", () => {
    const values = form((v) => {
      v.hasVariants = true
      v.variants[0].weight = "1000000"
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

  it.each([
    ["0", "Informe o peso em gramas, só números (como 250)."],
    ["2,5", "Informe o peso em gramas, só números (como 250)."],
    ["1000001", "Peso acima de 1.000.000 g (1 tonelada). Confira o número."],
  ])("refuses weight %s", (weight, message) => {
    expect(issues(form((v) => (v.variants[0].weight = weight)))).toEqual([
      ["variants.0.weight", message],
    ])
  })
})

describe("createProductRequest", () => {
  it("turns text into cents, grams and clean barcodes; no label without variations", () => {
    const values = form((v) => {
      v.name = " Kaiak "
      v.variants[0].label = "sobra de antes"
      v.variants[0].price = "1.234,5"
      v.variants[0].weight = "250"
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
          weight_grams: 250,
          barcodes: ["7891000315507"],
        },
      ],
    })
  })
})
