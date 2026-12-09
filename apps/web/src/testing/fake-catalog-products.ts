import { z } from "zod"

import type {
  CreateProductRequest,
  NamedRef,
  UpdateProductRequest,
  UpdateVariantRequest,
  VariantInput,
} from "@/features/catalog/types"
import {
  CatalogStore,
  isGtin,
  nameKey,
  type StoredProduct,
  type StoredVariant,
} from "@/testing/fake-catalog-store"

// Product and variant writes of FakeCatalogApi, with the contract's rules
// and English details. Each check answers a `Rejection` the HTTP side turns
// into problem+json; null means "fine".

export type Rejection = { status: number; detail: string }

// What the fake accepts; a body the real API would reject fails the test.
const variantBody: z.ZodType<VariantInput> = z.strictObject({
  label: z.string().nullable().optional(),
  weight_grams: z.number().int().nullable().optional(),
  sale_price_cents: z.number().int(),
  barcodes: z.array(z.string()).optional(),
})
export const createProductBody: z.ZodType<CreateProductRequest> =
  z.strictObject({
    name: z.string(),
    description: z.string().nullable().optional(),
    brand_id: z.string().nullable().optional(),
    category_id: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
    variants: z.array(variantBody),
  })
export const updateProductBody: z.ZodType<UpdateProductRequest> =
  z.strictObject({
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    brand_id: z.string().nullable().optional(),
    category_id: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
  })
export const updateVariantBody: z.ZodType<UpdateVariantRequest> =
  z.strictObject({
    label: z.string().nullable().optional(),
    weight_grams: z.number().int().nullable().optional(),
    sale_price_cents: z.number().int().optional(),
    barcodes: z.array(z.string()).optional(),
  })
export { variantBody }

type Fields = UpdateProductRequest

/** Name, description, brand and category checks shared by create and update. */
export function checkProductFields(
  store: CatalogStore,
  fields: Fields
): Rejection | null {
  const name = fields.name?.trim()
  if (name !== undefined && (name.length < 1 || name.length > 120))
    return { status: 422, detail: "name: must be 1 to 120 characters" }
  if ((fields.description?.length ?? 0) > 2000)
    return { status: 422, detail: "description: at most 2000 characters" }
  if (fields.brand_id && !store.brands.some((b) => b.id === fields.brand_id))
    return { status: 422, detail: `brand_id: unknown brand ${fields.brand_id}` }
  if (
    fields.category_id &&
    !store.categories.some((c) => c.id === fields.category_id)
  )
    return {
      status: 422,
      detail: `category_id: unknown category ${fields.category_id}`,
    }
  return null
}

function checkVariantValues(
  input: { weight_grams?: number | null; sale_price_cents?: number },
  field: string
): Rejection | null {
  if (input.sale_price_cents !== undefined && input.sale_price_cents < 0)
    return { status: 422, detail: `${field}.sale_price_cents: must be ≥ 0` }
  if (input.weight_grams != null && input.weight_grams <= 0)
    return { status: 422, detail: `${field}.weight_grams: must be > 0` }
  return null
}

/** Format first (422), then uniqueness across the company (409). */
export function checkBarcodes(
  store: CatalogStore,
  barcodes: readonly string[],
  field: string,
  ownVariantId?: string
): Rejection | null {
  for (const [index, code] of barcodes.entries()) {
    if (!isGtin(code))
      return {
        status: 422,
        detail: `${field}.barcodes[${index}]: "${code}" is not a valid GTIN (8, 12, 13 or 14 digits with a valid check digit)`,
      }
  }
  for (const [index, code] of barcodes.entries()) {
    const twice = barcodes.indexOf(code) !== index
    const owner = store.barcodeOwner(code, ownVariantId)
    if (twice || owner)
      return {
        status: 409,
        detail: `barcode ${code} is already used by product "${owner?.product.name ?? "this product"}"`,
      }
  }
  return null
}

/** 2+ active variants: every label non-empty and distinct (case-insensitive). */
export function checkLabels(
  labels: ReadonlyArray<string | null | undefined>
): Rejection | null {
  if (labels.length < 2) return null
  const keys = labels.map((label) => nameKey(label ?? ""))
  const blank = keys.findIndex((key) => key === "")
  if (blank !== -1)
    return {
      status: 422,
      detail: `variants[${blank}].label: required when a product has more than one variant`,
    }
  const repeated = keys.findIndex((key, i) => keys.indexOf(key) !== i)
  if (repeated !== -1)
    return {
      status: 422,
      detail: `variants[${repeated}].label: "${labels[repeated]}" is already used by another variant of this product`,
    }
  return null
}

export function checkNewVariants(
  store: CatalogStore,
  variants: readonly VariantInput[]
): Rejection | null {
  if (variants.length === 0)
    return { status: 422, detail: "variants: at least one is required" }
  const labels = checkLabels(variants.map((variant) => variant.label))
  if (labels) return labels
  const all = variants.flatMap((variant) => variant.barcodes ?? [])
  for (const [index, variant] of variants.entries()) {
    const field = `variants[${index}]`
    const values = checkVariantValues(variant, field)
    if (values) return values
    const codes = checkBarcodes(store, variant.barcodes ?? [], field)
    if (codes) return codes
  }
  const twice = all.find((code, i) => all.indexOf(code) !== i)
  if (twice)
    return {
      status: 409,
      detail: `barcode ${twice} is already used by product "this product"`,
    }
  return null
}

/** A new stored variant, with the first entry of its price history. */
export function storeVariant(
  store: CatalogStore,
  input: VariantInput,
  by: NamedRef
): StoredVariant {
  return {
    id: store.nextId("variant"),
    label: input.label?.trim() || null,
    weight_grams: input.weight_grams ?? null,
    sale_price_cents: input.sale_price_cents,
    barcodes: [...(input.barcodes ?? [])],
    archived: false,
    prices: [
      {
        sale_price_cents: input.sale_price_cents,
        changed_at: store.now(),
        changed_by: { id: by.id, display_name: by.name },
      },
    ],
  }
}

/** Applies a validated PATCH to `variant`, recording a price change. */
export function patchVariant(
  store: CatalogStore,
  variant: StoredVariant,
  input: UpdateVariantRequest,
  by: NamedRef
): void {
  if (input.label !== undefined) variant.label = input.label?.trim() || null
  if (input.weight_grams !== undefined)
    variant.weight_grams = input.weight_grams
  if (input.barcodes !== undefined) variant.barcodes = [...input.barcodes]
  const price = input.sale_price_cents
  if (price !== undefined && price !== variant.sale_price_cents) {
    variant.sale_price_cents = price
    variant.prices.unshift({
      sale_price_cents: price,
      changed_at: store.now(),
      changed_by: { id: by.id, display_name: by.name },
    })
  }
}

/** Applies validated product fields (name trimmed, tags by name). */
export function patchProduct(
  store: CatalogStore,
  product: StoredProduct,
  input: Fields
): void {
  if (input.name !== undefined) product.name = input.name.trim()
  if (input.description !== undefined)
    product.description = input.description?.trim() || null
  if (input.brand_id !== undefined) product.brandId = input.brand_id
  if (input.category_id !== undefined) product.categoryId = input.category_id
  if (input.tags !== undefined) product.tagIds = store.tagIdsFor(input.tags)
  product.updated_at = store.now()
}

export function activeVariants(product: StoredProduct): StoredVariant[] {
  return product.variants.filter((variant) => !variant.archived)
}

/** Search, filters and name order of `GET /catalog/products`. */
export function matchesQuery(
  store: CatalogStore,
  product: StoredProduct,
  query: URLSearchParams
): boolean {
  if (product.archived !== (query.get("archived") === "true")) return false
  const brand = query.get("brand_id")
  if (brand && product.brandId !== brand) return false
  const category = query.get("category_id")
  if (
    category &&
    !store.categoryWithChildren(category).includes(product.categoryId ?? "")
  )
    return false
  const tag = query.get("tag")
  const tagIds = tag
    ? store.tags.filter((t) => nameKey(t.name) === nameKey(tag))
    : []
  if (tag && !tagIds.some((t) => product.tagIds.includes(t.id))) return false
  const search = nameKey(query.get("search") ?? "")
  if (search === "") return true
  if (nameKey(product.name).includes(search)) return true
  return product.variants.some(
    (variant) =>
      nameKey(variant.label ?? "").includes(search) ||
      variant.barcodes.includes(search)
  )
}
