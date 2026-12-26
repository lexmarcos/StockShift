import type { FieldPath } from "react-hook-form"

import type { NetContent, PhotoReading, ReadingField } from "@/types/api"

import type { ProductFormValues, VariantFormValues } from "./product-form"

// What a photo reading may write into "Novo produto": only fields still
// empty at the moment the answer arrives, never one she typed (even while
// the photo was being read). The photo is of one product: the reading never
// turns variations on. Weight or volume and barcode go to the product's row,
// or to the first variation while the others are still blank; once she
// filled another one it's unclear which the photo shows, so they stay.

/** A form field a reading can fill, as the hints name it. */
export type HintField =
  | "name"
  | "brandId"
  | "categoryId"
  | "tags"
  | "description"
  | "netContent"
  | "barcode"

/** "read" = filled from the photo; "uncertain" = filled, but the model doubted it. */
export type HintStrength = "read" | "uncertain"

export type ReadingHints = Partial<Record<HintField, HintStrength>>

export const HINT_FIELDS: readonly HintField[] = [
  "name",
  "brandId",
  "categoryId",
  "tags",
  "description",
  "netContent",
  "barcode",
]

/** The form path whose edits clear each hint. */
export const HINT_FIELD_PATHS: Record<
  HintField,
  FieldPath<ProductFormValues>
> = {
  name: "name",
  brandId: "brandId",
  categoryId: "categoryId",
  tags: "tags",
  description: "description",
  netContent: "variants.0.netContent",
  barcode: "variants.0.barcodes.0.value",
}

const FROM_ANSWER: Record<ReadingField, HintField> = {
  name: "name",
  net_content: "netContent",
  brand_id: "brandId",
  category_id: "categoryId",
  tag_ids: "tags",
  description: "description",
  barcode: "barcode",
}

/** What to write: plain values, the first row's net content and barcode apart. */
export type ReadingFill = {
  name?: string
  brandId?: string
  categoryId?: string
  tags?: string[]
  description?: string
  netContent?: NetContent
  barcode?: string
  hints: ReadingHints
  /** A brand printed on the package that she hasn't registered. */
  brandOnLabel: string | null
}

const blank = (text: string) => text.trim() === ""

function isBlankRow(row: VariantFormValues): boolean {
  const { label, price, netContent, barcodes } = row
  return [label, price, netContent, ...barcodes.map((b) => b.value)].every(
    blank
  )
}

/** The first row, while no other says anything yet. */
function rowToFill(values: ProductFormValues): VariantFormValues | undefined {
  const [first, ...others] = values.variants
  return others.every(isBlankRow) ? first : undefined
}

/**
 * Whether a reading could still fill something: any readable field empty.
 *
 * @example hasEmptyReadableField(emptyProductForm()) // true
 */
export function hasEmptyReadableField(values: ProductFormValues): boolean {
  return emptyTargets(values).size > 0
}

function emptyTargets(values: ProductFormValues): Set<HintField> {
  const row = rowToFill(values)
  const empty = new Set<HintField>()
  if (blank(values.name)) empty.add("name")
  if (values.brandId === null) empty.add("brandId")
  if (values.categoryId === null) empty.add("categoryId")
  if (values.tags.length === 0) empty.add("tags")
  if (blank(values.description)) empty.add("description")
  if (row && blank(row.netContent)) empty.add("netContent")
  if (row?.barcodes.every((b) => blank(b.value))) empty.add("barcode")
  return empty
}

function suggestions(
  reading: PhotoReading,
  tagNames: ReadonlyMap<string, string>
): Omit<ReadingFill, "hints" | "brandOnLabel"> {
  const tags = reading.tag_ids.flatMap((id) => tagNames.get(id) ?? [])
  return {
    name: reading.name ?? undefined,
    brandId: reading.brand_id ?? undefined,
    categoryId: reading.category_id ?? undefined,
    tags: tags.length > 0 ? tags : undefined,
    description: reading.description ?? undefined,
    netContent: reading.net_content ?? undefined,
    barcode: reading.barcode ?? undefined,
  }
}

/**
 * The part of `reading` that goes into `values` (the form as it is now):
 * each suggestion lands only where the field is empty, and gets a hint,
 * stronger when the model listed it as uncertain. Tags come back as ids
 * and are written by name (`tagNames`: id → name).
 *
 * @example fillFromReading(form.getValues(), reading, new Map([[tag.id, tag.name]]))
 */
export function fillFromReading(
  values: ProductFormValues,
  reading: PhotoReading,
  tagNames: ReadonlyMap<string, string>
): ReadingFill {
  const empty = emptyTargets(values)
  const doubts = new Set(reading.uncertain.map((field) => FROM_ANSWER[field]))
  const fill: ReadingFill = { hints: {}, brandOnLabel: null }
  const offered = suggestions(reading, tagNames)
  for (const field of HINT_FIELDS) {
    const value = offered[field]
    if (value === undefined || !empty.has(field)) continue
    Object.assign(fill, { [field]: value })
    fill.hints[field] = doubts.has(field) ? "uncertain" : "read"
  }
  if (values.brandId === null && !reading.brand_id && reading.brand_on_label)
    fill.brandOnLabel = reading.brand_on_label
  return fill
}
