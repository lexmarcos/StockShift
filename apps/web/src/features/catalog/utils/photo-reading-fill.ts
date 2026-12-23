import type { FieldPath } from "react-hook-form"

import type { PhotoReading, ReadingField } from "@/types/api"

import type { ProductFormValues } from "./product-form"

// What a photo reading may write into "Novo produto": only fields still
// empty at the moment the answer arrives, never one she typed (even while
// the photo was being read). Size and barcode go to the only variant row;
// with several rows it's unclear which one the photo shows, so they stay.

/** A form field a reading can fill, as the hints name it. */
export type HintField =
  | "name"
  | "brandId"
  | "categoryId"
  | "tags"
  | "description"
  | "label"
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
  "label",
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
  label: "variants.0.label",
  barcode: "variants.0.barcodes.0.value",
}

const FROM_ANSWER: Record<ReadingField, HintField> = {
  name: "name",
  label: "label",
  brand_id: "brandId",
  category_id: "categoryId",
  tag_ids: "tags",
  description: "description",
  barcode: "barcode",
}

/** What to write: plain values, the variant row's label and barcode apart. */
export type ReadingFill = {
  name?: string
  brandId?: string
  categoryId?: string
  tags?: string[]
  description?: string
  /** Turns on "Este produto tem variações" with this one labelled row. */
  label?: string
  barcode?: string
  hints: ReadingHints
  /** A brand printed on the package that she hasn't registered. */
  brandOnLabel: string | null
}

const blank = (text: string) => text.trim() === ""

function onlyRow(values: ProductFormValues) {
  return values.variants.length === 1 ? values.variants[0] : undefined
}

/** The fields a reading may write into: every one, or a page's own (`only`). */
export type ReadableFields = ReadonlySet<HintField> | undefined

/**
 * Whether a reading could still fill something: any readable field (of
 * `only`, when given) empty.
 *
 * @example hasEmptyReadableField(emptyProductForm()) // true
 */
export function hasEmptyReadableField(
  values: ProductFormValues,
  only?: ReadableFields
): boolean {
  return emptyTargets(values, only).size > 0
}

function emptyTargets(
  values: ProductFormValues,
  only?: ReadableFields
): Set<HintField> {
  const row = onlyRow(values)
  const empty = new Set<HintField>()
  if (blank(values.name)) empty.add("name")
  if (values.brandId === null) empty.add("brandId")
  if (values.categoryId === null) empty.add("categoryId")
  if (values.tags.length === 0) empty.add("tags")
  if (blank(values.description)) empty.add("description")
  if (row && blank(row.label)) empty.add("label")
  if (row?.barcodes.every((b) => blank(b.value))) empty.add("barcode")
  return only ? new Set([...empty].filter((field) => only.has(field))) : empty
}

function suggestions(
  reading: PhotoReading,
  tagNames: ReadonlyMap<string, string>
): Partial<Record<HintField, string | string[]>> {
  const tags = reading.tag_ids.flatMap((id) => tagNames.get(id) ?? [])
  return {
    name: reading.name ?? undefined,
    brandId: reading.brand_id ?? undefined,
    categoryId: reading.category_id ?? undefined,
    tags: tags.length > 0 ? tags : undefined,
    description: reading.description ?? undefined,
    label: reading.label ?? undefined,
    barcode: reading.barcode ?? undefined,
  }
}

/**
 * The part of `reading` that goes into `values` (the form as it is now):
 * each suggestion lands only where the field is empty, and gets a hint,
 * stronger when the model listed it as uncertain. Tags come back as ids
 * and are written by name (`tagNames`: id → name). `only` keeps it to the
 * fields a page shows ("Produto novo" in the entry: never a description or
 * características she never saw, which would be saved with the product).
 *
 * @example fillFromReading(form.getValues(), reading, new Map([[tag.id, tag.name]]))
 * @example fillFromReading(values, reading, names, new Set(["name", "brandId", "categoryId", "label"]))
 */
export function fillFromReading(
  values: ProductFormValues,
  reading: PhotoReading,
  tagNames: ReadonlyMap<string, string>,
  only?: ReadableFields
): ReadingFill {
  const empty = emptyTargets(values, only)
  const doubts = new Set(reading.uncertain.map((field) => FROM_ANSWER[field]))
  const fill: ReadingFill = { hints: {}, brandOnLabel: null }
  const offered = suggestions(reading, tagNames)
  for (const field of HINT_FIELDS) {
    const value = offered[field]
    if (value === undefined || !empty.has(field)) continue
    Object.assign(fill, { [field]: value })
    fill.hints[field] = doubts.has(field) ? "uncertain" : "read"
  }
  const brandShown = only?.has("brandId") ?? true
  if (
    brandShown &&
    values.brandId === null &&
    !reading.brand_id &&
    reading.brand_on_label
  )
    fill.brandOnLabel = reading.brand_on_label
  return fill
}
