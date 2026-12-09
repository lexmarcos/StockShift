import type {
  Photo,
  Product,
  UpdateProductRequest,
  UpdateVariantRequest,
  Variant,
  VariantInput,
} from "../types"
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
  | { kind: "create-variant"; variantIndex: number; body: VariantInput }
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

/** Only the variant fields that changed; null when none did. */
export function variantChanges(
  baseline: Variant,
  next: Required<VariantInput>
): UpdateVariantRequest | null {
  const body: UpdateVariantRequest = {}
  if (next.label !== baseline.label) body.label = next.label
  if (next.sale_price_cents !== baseline.sale_price_cents)
    body.sale_price_cents = next.sale_price_cents
  if (next.weight_grams !== baseline.weight_grams)
    body.weight_grams = next.weight_grams
  if (!sameList(next.barcodes, baseline.barcodes)) body.barcodes = next.barcodes
  return Object.keys(body).length > 0 ? body : null
}

/**
 * Variant calls in an order the API's rules accept at every step:
 * labelled edits first (a simple product's variant gets its label before a
 * second one arrives), then new variants, then archives (never leaving zero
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
  values.variants.forEach((variant, variantIndex) => {
    const next = variantInput(variant, values.hasVariants)
    const current = baseline.variants.find((v) => v.id === variant.id)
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
  const kept = new Set(values.variants.map((variant) => variant.id))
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
