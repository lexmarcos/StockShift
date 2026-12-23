import { describe, expect, it } from "vitest"

import { entryProductForm, entryProductValues } from "./entry-product-form"
import { createProductRequest } from "./product-form"

describe("the short form of a product registered in the entry", () => {
  it("is a simple product with the code when no size is given", () => {
    const form = entryProductForm("4006381333931", {
      name: "Batom Matte",
      price: "49,90",
    })
    expect(createProductRequest(form)).toEqual({
      name: "Batom Matte",
      description: null,
      brand_id: null,
      category_id: null,
      tags: [],
      variants: [
        {
          label: null,
          sale_price_cents: 4990,
          weight_grams: null,
          barcodes: ["4006381333931"],
        },
      ],
    })
  })

  it("is one labelled variation with a size, and none of the code without one", () => {
    const form = entryProductForm(null, {
      name: "Kaiak",
      label: "50 ml",
      price: "89,90",
    })
    expect(form.hasVariants).toBe(true)
    expect(createProductRequest(form).variants).toEqual([
      {
        label: "50 ml",
        sale_price_cents: 8990,
        weight_grams: null,
        barcodes: [],
      },
    ])
  })

  it("keeps on the device exactly what the page shows", () => {
    const values = {
      name: "Kaiak",
      label: "50 ml",
      brandId: "b1",
      categoryId: "c1",
      price: "89,90",
    }
    expect(
      entryProductValues(entryProductForm("4006381333931", values))
    ).toEqual(values)
  })
})
