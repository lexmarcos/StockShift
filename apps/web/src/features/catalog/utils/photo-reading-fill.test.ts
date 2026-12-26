import { describe, expect, it } from "vitest"

import type { PhotoReading } from "@/types/api"

import { fillFromReading, hasEmptyReadableField } from "./photo-reading-fill"
import {
  emptyProductForm,
  emptyVariant,
  type ProductFormValues,
} from "./product-form"

const ML_100 = { amount_tenths: 1000, unit: "ml" } as const
const TAGS = new Map([["tag-1", "Amadeirado"]])

function reading(overrides: Partial<PhotoReading> = {}): PhotoReading {
  return {
    name: "Essencial Duo",
    net_content: ML_100,
    brand_id: "brand-1",
    brand_on_label: null,
    category_id: "cat-1",
    tag_ids: ["tag-1", "tag-unknown"],
    description: "Deo parfum masculino.",
    barcode: "7891000315507",
    uncertain: [],
    ...overrides,
  }
}

function filledForm(): ProductFormValues {
  return {
    ...emptyProductForm("7891000315507"),
    name: "Kaiak",
    brandId: "b",
    categoryId: "c",
    tags: ["Doce"],
    description: "x",
    hasVariants: true,
    variants: [
      { ...emptyVariant("7891000315507"), label: "50 ml", netContent: "50" },
    ],
  }
}

/** Two variations: the first blank, the second with only a price. */
function withSecond(price: string): ProductFormValues {
  return {
    ...emptyProductForm(),
    hasVariants: true,
    variants: [emptyVariant(), { ...emptyVariant(), price }],
  }
}

describe("hasEmptyReadableField", () => {
  it("is true for a new form and false once every readable field is filled", () => {
    expect(hasEmptyReadableField(emptyProductForm())).toBe(true)
    expect(hasEmptyReadableField(filledForm())).toBe(false)
  })

  it("ignores net content and barcode once a second variation is filled", () => {
    const second = { ...emptyVariant(), label: "50 ml" }
    const two = { ...filledForm(), variants: [emptyVariant(), second] }
    expect(hasEmptyReadableField(two)).toBe(false)
  })
})

describe("fillFromReading", () => {
  it("fills every empty field, tags by name, unknown tag ids dropped", () => {
    const fill = fillFromReading(emptyProductForm(), reading(), TAGS)
    expect(fill).toMatchObject({
      name: "Essencial Duo",
      brandId: "brand-1",
      categoryId: "cat-1",
      tags: ["Amadeirado"],
      description: "Deo parfum masculino.",
      netContent: ML_100,
      barcode: "7891000315507",
      brandOnLabel: null,
    })
    expect(Object.values(fill.hints).every((h) => h === "read")).toBe(true)
    expect(Object.keys(fill.hints)).toHaveLength(7)
  })

  it("leaves alone every field that already has a value", () => {
    const fill = fillFromReading(filledForm(), reading(), TAGS)
    expect(fill).toEqual({ hints: {}, brandOnLabel: null })
  })

  it("fills the first variation while the others are blank, and none after", () => {
    expect(fillFromReading(withSecond(""), reading(), TAGS)).toMatchObject({
      netContent: ML_100,
      barcode: "7891000315507",
    })
    const fill = fillFromReading(withSecond("49,90"), reading(), TAGS)
    expect(fill.netContent).toBeUndefined()
    expect(fill.barcode).toBeUndefined()
  })

  it("marks uncertain fields, only those it fills", () => {
    const form = { ...emptyProductForm(), name: "Typed" }
    const fill = fillFromReading(
      form,
      reading({ uncertain: ["name", "net_content"] }),
      TAGS
    )
    expect(fill.hints.netContent).toBe("uncertain")
    expect(fill.hints.name).toBeUndefined()
    expect(fill.hints.barcode).toBe("read")
  })

  it("names an unregistered brand only while no brand is chosen", () => {
    const answer = reading({ brand_id: null, brand_on_label: "Eudora" })
    expect(fillFromReading(emptyProductForm(), answer, TAGS).brandOnLabel).toBe(
      "Eudora"
    )
    expect(fillFromReading(filledForm(), answer, TAGS).brandOnLabel).toBeNull()
  })
})
