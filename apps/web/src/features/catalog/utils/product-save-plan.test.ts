import { describe, expect, it } from "vitest"

import type { Photo, Product, Variant } from "@/types/api"

import { productFormValues, type ProductFormValues } from "./product-form"
import {
  photoSteps,
  planProductSave,
  type PhotoItem,
} from "./product-save-plan"

function variant(id: string, label: string | null, price: number): Variant {
  return {
    id,
    label,
    net_content: null,
    sale_price_cents: price,
    barcodes: [],
    archived: false,
  }
}

function photo(id: string): Photo {
  return {
    id,
    url: `/catalog/photos/${id}`,
    content_type: "image/png",
    width: 1,
    height: 1,
  }
}

function product(variants: Variant[], photos: Photo[] = []): Product {
  return {
    id: "p-1",
    name: "Kaiak",
    description: null,
    brand: null,
    category: null,
    tags: [{ id: "t-1", name: "Amadeirado" }],
    photos,
    variants,
    archived: false,
    created_at: "2026-12-01T12:00:00Z",
    updated_at: "2026-12-01T12:00:00Z",
  }
}

const saved = (p: Photo): PhotoItem => ({ kind: "saved", key: p.id, photo: p })
const fresh = (key: string): PhotoItem => ({
  kind: "new",
  key,
  file: new Blob(["x"]),
  previewUrl: `blob:${key}`,
})

function edit(base: Product, change: (values: ProductFormValues) => void) {
  const values = productFormValues(base)
  change(values)
  return values
}

describe("planProductSave", () => {
  it("plans nothing when nothing changed", () => {
    const base = product([variant("v-1", null, 6990)], [photo("f-1")])
    expect(
      planProductSave(base, productFormValues(base), [saved(photo("f-1"))])
    ).toEqual([])
  })

  it("sends the net content when only its unit changed, and null when cleared", () => {
    const base = product([
      {
        ...variant("v-1", null, 3990),
        net_content: { amount_tenths: 35, unit: "g" },
      },
    ])
    expect(planProductSave(base, productFormValues(base), [])).toEqual([])
    const ml = edit(base, (v) => {
      if (v.variants[0]) v.variants[0].netContentUnit = "ml"
    })
    expect(planProductSave(base, ml, [])).toEqual([
      {
        kind: "update-variant",
        variantIndex: 0,
        variantId: "v-1",
        body: { net_content: { amount_tenths: 35, unit: "ml" } },
      },
    ])
    const cleared = edit(base, (v) => {
      if (v.variants[0]) v.variants[0].netContent = ""
    })
    expect(planProductSave(base, cleared, [])).toEqual([
      {
        kind: "update-variant",
        variantIndex: 0,
        variantId: "v-1",
        body: { net_content: null },
      },
    ])
  })

  it("sends only the product fields that changed (tags compared case-insensitively)", () => {
    const base = product([variant("v-1", null, 6990)])
    const values = edit(base, (v) => {
      v.name = "  Kaiak Aventura "
      v.tags = ["amadeirado"]
    })
    expect(planProductSave(base, values, [])).toEqual([
      { kind: "update-product", body: { name: "Kaiak Aventura" } },
    ])
  })

  it("labels the simple variant before adding the second one", () => {
    const base = product([variant("v-1", null, 6990)])
    const values = edit(base, (v) => {
      v.hasVariants = true
      v.variants[0].label = "25 ml"
      v.variants.push({
        key: "k",
        label: "100 ml",
        price: "139,90",
        netContent: "",
        netContentUnit: "g",
        barcodes: [],
      })
    })
    expect(planProductSave(base, values, []).map((s) => s.kind)).toEqual([
      "update-variant",
      "create-variant",
    ])
  })

  it("archives the others before clearing the last label", () => {
    const base = product([
      variant("v-1", "25 ml", 6990),
      variant("v-2", "100 ml", 13990),
    ])
    const values = edit(base, (v) => {
      v.hasVariants = false
      v.variants.splice(1, 1)
    })
    expect(planProductSave(base, values, [])).toEqual([
      { kind: "archive-variant", variantId: "v-2" },
      {
        kind: "update-variant",
        variantIndex: 0,
        variantId: "v-1",
        body: { label: null },
      },
    ])
  })

  it("adds the replacement before archiving the old variant, so one stays active", () => {
    const base = product([
      variant("v-1", "25 ml", 6990),
      variant("v-2", "100 ml", 13990),
    ])
    const values = edit(base, (v) => {
      v.variants = [
        {
          key: "a",
          label: "50 ml",
          price: "89,90",
          netContent: "",
          netContentUnit: "g",
          barcodes: [],
        },
        {
          key: "b",
          label: "75 ml",
          price: "99,90",
          netContent: "",
          netContentUnit: "g",
          barcodes: [],
        },
      ]
    })
    expect(planProductSave(base, values, []).map((s) => s.kind)).toEqual([
      "create-variant",
      "create-variant",
      "archive-variant",
      "archive-variant",
    ])
  })

  it("reuses a simple product's variant when she replaced its row, so no step leaves it unlabelled beside another", () => {
    const base = product([variant("v-1", null, 6990)])
    const values = edit(base, (v) => {
      v.hasVariants = true
      v.variants = [
        {
          key: "a",
          label: "50 ml",
          price: "89,90",
          netContent: "",
          netContentUnit: "g",
          barcodes: [],
        },
        {
          key: "b",
          label: "100 ml",
          price: "139,90",
          netContent: "",
          netContentUnit: "g",
          barcodes: [],
        },
      ]
    })
    expect(planProductSave(base, values, [])).toEqual([
      {
        kind: "update-variant",
        variantIndex: 0,
        variantId: "v-1",
        body: { label: "50 ml", sale_price_cents: 8990 },
      },
      {
        kind: "create-variant",
        variantIndex: 1,
        body: {
          label: "100 ml",
          sale_price_cents: 13990,
          net_content: null,
          barcodes: [],
        },
      },
    ])
  })

  it("back to simple with a new row: an old variant takes its values once the others are archived", () => {
    const base = product([
      variant("v-1", "25 ml", 6990),
      variant("v-2", "100 ml", 13990),
    ])
    const values = edit(base, (v) => {
      v.hasVariants = false
      v.variants = [
        {
          key: "a",
          label: "",
          price: "89,90",
          netContent: "",
          netContentUnit: "g",
          barcodes: [],
        },
      ]
    })
    expect(planProductSave(base, values, [])).toEqual([
      { kind: "archive-variant", variantId: "v-2" },
      {
        kind: "update-variant",
        variantIndex: 0,
        variantId: "v-1",
        body: { label: null, sale_price_cents: 8990 },
      },
    ])
  })

  it("compares barcodes in any order (the API returns them sorted)", () => {
    const base = product([
      {
        ...variant("v-1", null, 6990),
        barcodes: ["4006381333931", "7891000315507"],
      },
    ])
    const values = edit(base, (v) => {
      v.variants[0].barcodes = [
        { value: "7891000315507" },
        { value: "4006381333931" },
      ]
    })
    expect(planProductSave(base, values, [])).toEqual([])
  })

  it("doesn't create again a variant whose id the form already got", () => {
    const base = product([
      variant("v-1", "25 ml", 6990),
      variant("v-2", "100 ml", 13990),
    ])
    const values = productFormValues(base)
    expect(planProductSave(base, values, [])).toEqual([])
  })
})

describe("photoSteps", () => {
  it("deletes removed photos first, then uploads, then reorders when needed", () => {
    const a = photo("f-a")
    const b = photo("f-b")
    expect(photoSteps([a, b], [fresh("n-1"), saved(a)])).toEqual([
      { kind: "delete-photo", photoId: "f-b" },
      { kind: "upload-photo", photoKey: "n-1" },
      { kind: "reorder-photos" },
    ])
  })

  it("skips the reorder when uploads land where the form has them", () => {
    const a = photo("f-a")
    expect(photoSteps([a], [saved(a), fresh("n-1")])).toEqual([
      { kind: "upload-photo", photoKey: "n-1" },
    ])
  })

  it("reorders when she picks another cover", () => {
    const a = photo("f-a")
    const b = photo("f-b")
    expect(photoSteps([a, b], [saved(b), saved(a)])).toEqual([
      { kind: "reorder-photos" },
    ])
  })
})
