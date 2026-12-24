import type {
  NetContent,
  Photo,
  Product,
  UpdateProductRequest,
  UpdateVariantRequest,
  Variant,
  NewVariantRequest,
} from "@/types/api"

import { nameKeyOf } from "./name-key"
import { variantInput, type ProductFormValues } from "./product-form"

// Saving an edited product is a sequence of calls (the API edits product
// fields, each variant and each photo separately). This module only
// decides the sequence, from what the server has now (`baseline`) and what
// the form shows; `hooks/use-save-product.ts` runs it. Computed again from a
// fresh baseline on every save, so a retry after a half-done save only
// does what's left.

/** A photo in the form: already on the server, or picked and not sent yet. */
export type PhotoItem =
  | { kind: "saved"; key: string; photo: Photo }
  | {
      kind: "new"
      key: string
      file: Blob
      previewUrl: string
      /** Why the last upload failed, shown on the photo. */
      error?: string
    }

export type SaveStep =
  | { kind: "update-product"; body: UpdateProductRequest }
  | {
      kind: "update-variant"
      variantIndex: number
      variantId: string
      body: UpdateVariantRequest
    }
  | { kind: "create-variant"; variantIndex: number; body: NewVariantRequest }
  | { kind: "archive-variant"; variantId: string }
  | { kind: "delete-photo"; photoId: string }
  | { kind: "upload-photo"; photoKey: string }
  | { kind: "reorder-photos" }

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}

/** Only the product fields that changed; null when none did. */
export function productChanges(
  baseline: Product,
  values: ProductFormValues
): UpdateProductRequest | null {
  const body: UpdateProductRequest = {}
  const description = values.description.trim()
  if (values.name.trim() !== baseline.name) body.name = values.name.trim()
  if (description !== (baseline.description ?? ""))
    body.description = description === "" ? null : description
  if (values.brandId !== (baseline.brand?.id ?? null))
    body.brand_id = values.brandId
  if (values.categoryId !== (baseline.category?.id ?? null))
    body.category_id = values.categoryId
  const tags = baseline.tags.map((tag) => tag.name)
  if (!sameList(values.tags.map(nameKeyOf), tags.map(nameKeyOf)))
    body.tags = values.tags
  return Object.keys(body).length > 0 ? body : null
}

/** Same codes in any order: the API returns a variant's barcodes sorted. */
function sameCodes(a: readonly string[], b: readonly string[]): boolean {
  return sameList(a.toSorted(), b.toSorted())
}

/** Same amount and same unit (changing only the unit is a change). */
function sameNetContent(a: NetContent | null, b: NetContent | null): boolean {
  if (a === null || b === null) return a === b
  return a.amount_tenths === b.amount_tenths && a.unit === b.unit
}

/** Only the variant fields that changed; null when none did. */
export function variantChanges(
  baseline: Variant,
  next: Required<NewVariantRequest>
): UpdateVariantRequest | null {
  const body: UpdateVariantRequest = {}
  if (next.label !== (baseline.label ?? null)) body.label = next.label
  if (next.sale_price_cents !== baseline.sale_price_cents)
    body.sale_price_cents = next.sale_price_cents
  if (!sameNetContent(next.net_content, baseline.net_content ?? null))
    body.net_content = next.net_content
  if (!sameCodes(next.barcodes, baseline.barcodes))
    body.barcodes = next.barcodes
  return Object.keys(body).length > 0 ? body : null
}

/**
 * The removed variant that must become a new row instead of being archived,
 * if any. The API refuses a product state with 2+ active variants and one
 * unlabelled at every step, and an add carries only the new variant. So
 * when the variant she removed has no label (a simple product whose row she
 * replaced), or the new row has none (back to simple with a new row), a
 * create-then-archive would pass through such a state: the old variant
 * takes the new row's values instead (PATCH), keeping its price history.
 */
function variantToReuse(
  removed: readonly Variant[],
  newRows: readonly number[],
  hasVariants: boolean
): Variant | undefined {
  if (newRows.length === 0) return undefined
  const unlabelled = removed.find((variant) => variant.label == null)
  return unlabelled ?? (hasVariants ? undefined : removed[0])
}

/** Which baseline variant each form row edits (undefined = a new one). */
function matchRows(
  baseline: Product,
  values: ProductFormValues
): Array<Variant | undefined> {
  const rows = values.variants.map((row) =>
    baseline.variants.find((v) => v.id === row.id)
  )
  const kept = new Set(rows.flatMap((variant) => (variant ? [variant.id] : [])))
  const removed = baseline.variants.filter(
    (variant) => !variant.archived && !kept.has(variant.id)
  )
  const newRows = rows.flatMap((variant, index) => (variant ? [] : [index]))
  const reused = variantToReuse(removed, newRows, values.hasVariants)
  const first = newRows[0]
  if (reused && first !== undefined) rows[first] = reused
  return rows
}

/**
 * Variant calls in an order the API's rules accept at every step:
 * labelled edits first (a simple product's variant gets its label before a
 * second one arrives — the API answers 422 "label the existing variant
 * first" otherwise), then new variants, then archives (never leaving zero
 * active), and last the edits that clear a label (only once the others are
 * archived, or "2+ variants need labels" refuses them).
 */
function variantSteps(
  baseline: Product,
  values: ProductFormValues
): SaveStep[] {
  const labelled: SaveStep[] = []
  const created: SaveStep[] = []
  const unlabelled: SaveStep[] = []
  const rows = matchRows(baseline, values)
  values.variants.forEach((variant, variantIndex) => {
    const next = variantInput(variant, values.hasVariants)
    const current = rows[variantIndex]
    if (!current) {
      created.push({ kind: "create-variant", variantIndex, body: next })
      return
    }
    const body = variantChanges(current, next)
    if (!body) return
    const step: SaveStep = {
      kind: "update-variant",
      variantIndex,
      variantId: current.id,
      body,
    }
    if (body.label === null) unlabelled.push(step)
    else labelled.push(step)
  })
  const kept = new Set(rows.map((variant) => variant?.id))
  const archived: SaveStep[] = baseline.variants
    .filter((variant) => !variant.archived && !kept.has(variant.id))
    .map((variant) => ({ kind: "archive-variant", variantId: variant.id }))
  return [...labelled, ...created, ...archived, ...unlabelled]
}

/**
 * Photo calls: removed ones go first (room under the 8-photo limit), then
 * uploads in the form's order, then one reorder when the server's order
 * (kept photos, then uploads) isn't the form's.
 */
export function photoSteps(
  baselinePhotos: readonly Photo[],
  items: readonly PhotoItem[]
): SaveStep[] {
  const keptIds = new Set(
    items.flatMap((item) => (item.kind === "saved" ? [item.photo.id] : []))
  )
  const deletes: SaveStep[] = baselinePhotos
    .filter((photo) => !keptIds.has(photo.id))
    .map((photo) => ({ kind: "delete-photo", photoId: photo.id }))
  const uploads: SaveStep[] = items
    .filter((item) => item.kind === "new")
    .map((item) => ({ kind: "upload-photo", photoKey: item.key }))
  const serverOrder = [
    ...baselinePhotos.filter((p) => keptIds.has(p.id)).map((p) => p.id),
    ...items.filter((item) => item.kind === "new").map((item) => item.key),
  ]
  const formOrder = items.map((item) =>
    item.kind === "saved" ? item.photo.id : item.key
  )
  const reorder: SaveStep[] = sameList(serverOrder, formOrder)
    ? []
    : [{ kind: "reorder-photos" }]
  return [...deletes, ...uploads, ...reorder]
}

/**
 * Everything one save of an existing product has to call, in order.
 *
 * @example planProductSave(await getProduct(id), form.getValues(), photos)
 */
export function planProductSave(
  baseline: Product,
  values: ProductFormValues,
  photos: readonly PhotoItem[]
): SaveStep[] {
  const product = productChanges(baseline, values)
  return [
    ...(product ? [{ kind: "update-product", body: product } as const] : []),
    ...variantSteps(baseline, values),
    ...photoSteps(baseline.photos, photos),
  ]
}
