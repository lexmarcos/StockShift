import { describe, expect, it } from "vitest"

import type { PhotoReading } from "@/types/api"

import { fillFromReading, hasEmptyReadableField } from "./photo-reading-fill"
import {
  emptyProductForm,
  emptyVariant,
  type ProductFormValues,
} from "./product-form"

const TAGS = new Map([["tag-1", "Amadeirado"]])

function reading(overrides: Partial<PhotoReading> = {}): PhotoReading {
  return {
    name: "Essencial Duo",
    label: "100 ml",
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
    variants: [{ ...emptyVariant("7891000315507"), label: "50 ml" }],
  }
}

describe("hasEmptyReadableField", () => {
  it("is true for a new form and false once every readable field is filled", () => {
    expect(hasEmptyReadableField(emptyProductForm())).toBe(true)
    expect(hasEmptyReadableField(filledForm())).toBe(false)
  })

  it("ignores size and barcode with several variation rows", () => {
    const two = { ...filledForm(), variants: [emptyVariant(), emptyVariant()] }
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
      label: "100 ml",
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

  it("leaves size and barcode alone with several variation rows", () => {
    const form = {
      ...emptyProductForm(),
      variants: [emptyVariant(), emptyVariant()],
    }
    const fill = fillFromReading(form, reading(), TAGS)
    expect(fill.label).toBeUndefined()
    expect(fill.barcode).toBeUndefined()
  })

  it("marks uncertain fields, only those it fills", () => {
    const form = { ...emptyProductForm(), name: "Typed" }
    const fill = fillFromReading(
      form,
      reading({ uncertain: ["name", "label"] }),
      TAGS
    )
    expect(fill.hints.label).toBe("uncertain")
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
