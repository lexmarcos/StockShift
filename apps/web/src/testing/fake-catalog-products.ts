import { z } from "zod"

import {
  checkActiveLabels,
  checkNewVariants,
  gtin14Key,
  notFound,
  parseBarcodes,
  parseGtin,
  parseNetContent,
  parseOptional,
  parsePrice,
  parseProductName,
  parseSearch,
  parseTags,
  quoted,
  RULE_DETAILS,
  type Parsed,
  type Rejection,
} from "@/testing/fake-catalog-rules"
import {
  CatalogStore,
  fold,
  nameKey,
  type StoredProduct,
  type StoredVariant,
} from "@/testing/fake-catalog-store"
import type {
  CreateProductRequest,
  NamedRef,
  NetContent,
  NewVariantRequest,
  UpdateProductRequest,
  UpdateVariantRequest,
} from "@/types/api"

// Product and variant writes of FakeCatalogApi, in the order the API checks
// them (apps/api/crates/catalog/module/src/app: products.rs, variants.rs):
// input rules first (422), then references (404), then the writes, whose
// barcode (409) and label (409/422) rules the database enforces. Each check
// answers a `Rejection` the HTTP side turns into problem+json.

export type { Rejection }

// What the fake accepts; a body the real API would reject fails the test.
const netContentBody: z.ZodType<NetContent> = z.strictObject({
  amount_tenths: z.number().int(),
  unit: z.enum(["g", "ml"]),
})
export const variantBody: z.ZodType<NewVariantRequest> = z.strictObject({
  label: z.string().nullable().optional(),
  net_content: netContentBody.nullable().optional(),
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
    name: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    brand_id: z.string().nullable().optional(),
    category_id: z.string().nullable().optional(),
    tags: z.array(z.string()).nullable().optional(),
  })
export const updateVariantBody: z.ZodType<UpdateVariantRequest> =
  z.strictObject({
    label: z.string().nullable().optional(),
    net_content: netContentBody.nullable().optional(),
    sale_price_cents: z.number().int().nullable().optional(),
    barcodes: z.array(z.string()).nullable().optional(),
  })

/** A variant whose fields passed the input rules. */
export type ValidVariant = {
  label: string | null
  net_content: NetContent | null
  sale_price_cents: number
  barcodes: string[]
}

/** `ValidVariant::parse`: barcodes, label, net content, price, in that order. */
export function parseVariant(input: NewVariantRequest): Parsed<ValidVariant> {
  const barcodes = parseBarcodes(input.barcodes ?? [])
  if (!barcodes.ok) return barcodes
  const label = parseOptional("label", input.label)
  if (!label.ok) return label
  const content =
    input.net_content == null ? null : parseNetContent(input.net_content)
  if (content && !content.ok) return content
  const price = parsePrice(input.sale_price_cents)
  if (!price.ok) return price
  return {
    ok: true,
    value: {
      label: label.value,
      net_content: content ? content.value : null,
      sale_price_cents: price.value,
      barcodes: barcodes.value,
    },
  }
}

/** Product fields that passed the input rules (absent = keep, on a PATCH). */
export type ValidFields = {
  name?: string
  description?: string | null
  tags?: string[]
}

function parseFields(input: UpdateProductRequest): Parsed<ValidFields> {
  const fields: ValidFields = {}
  if (input.name != null) {
    const name = parseProductName(input.name)
    if (!name.ok) return name
    fields.name = name.value
  }
  if (input.description !== undefined) {
    const description = parseOptional("description", input.description)
    if (!description.ok) return description
    fields.description = description.value
  }
  if (input.tags != null) {
    const tags = parseTags(input.tags)
    if (!tags.ok) return tags
    fields.tags = tags.value
  }
  return { ok: true, value: fields }
}

/** `ValidProduct::parse`: every variant, the set of variants, then the fields. */
export function parseNewProduct(
  input: CreateProductRequest
): Parsed<{ variants: ValidVariant[]; fields: ValidFields }> {
  const variants: ValidVariant[] = []
  for (const raw of input.variants) {
    const variant = parseVariant(raw)
    if (!variant.ok) return variant
    variants.push(variant.value)
  }
  const set = checkNewVariants(
    variants.map((v) => v.label),
    variants.flatMap((v) => v.barcodes)
  )
  if (set) return { ok: false, rejection: set }
  const fields = parseFields({ ...input, tags: input.tags ?? [] })
  if (!fields.ok) return fields
  return { ok: true, value: { variants, fields: fields.value } }
}

export function parseProductPatch(
  input: UpdateProductRequest
): Parsed<ValidFields> {
  return parseFields(input)
}

/** Brand and category ids must exist (another company's is a 404 too). */
export function checkReferences(
  store: CatalogStore,
  refs: { brand_id?: string | null; category_id?: string | null }
): Rejection | null {
  const { brand_id: brand, category_id: category } = refs
  if (brand && !store.brands.some((b) => b.id === brand))
    return notFound("brand", brand)
  if (category && !store.categories.some((c) => c.id === category))
    return notFound("category", category)
  return null
}

/** 409 naming the code as saved and the product holding it, like the API. */
export function barcodeTaken(
  store: CatalogStore,
  codes: readonly string[],
  ownVariantId?: string
): Rejection | null {
  const holders = codes
    .map((code) => store.barcodeOwner(code, ownVariantId))
    .filter((owner) => owner !== null)
    .toSorted((a, b) => (a.saved < b.saved ? -1 : 1))
  const first = holders[0]
  if (!first) return null
  return {
    status: 409,
    detail: `barcode ${first.saved} already belongs to product ${quoted(first.product.name)} (${first.product.id})`,
  }
}

/**
 * The label rules on a product's active variants after a write: a label
 * another active variant has (409, the unique index) is checked when the row
 * is written; a missing label among 2+ (422) at commit.
 */
export function labelTaken(
  product: StoredProduct,
  label: string | null,
  variantId?: string
): Rejection | null {
  if (label === null) return null
  const taken = activeVariants(product).some(
    (v) =>
      v.id !== variantId &&
      v.label !== null &&
      nameKey(v.label) === nameKey(label)
  )
  return taken ? { status: 409, detail: RULE_DETAILS.labelTaken } : null
}

export function labelsMissing(
  labels: ReadonlyArray<string | null>
): Rejection | null {
  if (labels.length < 2 || labels.every((label) => label !== null)) return null
  return { status: 422, detail: RULE_DETAILS.labelRequired }
}

/** A new stored variant, with the first entry of its price history. */
export function storeVariant(
  store: CatalogStore,
  input: ValidVariant,
  by: NamedRef
): StoredVariant {
  return {
    id: store.nextId("variant"),
    ...input,
    barcodes: [...input.barcodes],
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

/** Valid PATCH fields of a variant (`null` clears label and net content). */
export type VariantPatch = {
  label?: string | null
  net_content?: NetContent | null
  sale_price_cents?: number
  barcodes?: string[]
}

/** `ValidPatch::parse` of a variant: label, net content, price, barcodes. */
export function parseVariantPatch(
  input: UpdateVariantRequest
): Parsed<VariantPatch> {
  const patch: VariantPatch = {}
  if (input.label !== undefined) {
    const label = parseOptional("label", input.label)
    if (!label.ok) return label
    patch.label = label.value
  }
  if (input.net_content !== undefined) {
    const content =
      input.net_content === null ? null : parseNetContent(input.net_content)
    if (content && !content.ok) return content
    patch.net_content = content ? content.value : null
  }
  if (input.sale_price_cents != null) {
    const price = parsePrice(input.sale_price_cents)
    if (!price.ok) return price
    patch.sale_price_cents = price.value
  }
  if (input.barcodes != null) {
    const barcodes = parseBarcodes(input.barcodes)
    if (!barcodes.ok) return barcodes
    patch.barcodes = barcodes.value
  }
  return { ok: true, value: patch }
}

/** Applies a validated PATCH to `variant`, recording a price change. */
export function patchVariant(
  store: CatalogStore,
  variant: StoredVariant,
  patch: VariantPatch,
  by: NamedRef
): void {
  if (patch.label !== undefined) variant.label = patch.label
  if (patch.net_content !== undefined) variant.net_content = patch.net_content
  if (patch.barcodes !== undefined) variant.barcodes = [...patch.barcodes]
  const price = patch.sale_price_cents
  if (price !== undefined && price !== variant.sale_price_cents) {
    variant.sale_price_cents = price
    variant.prices.unshift({
      sale_price_cents: price,
      changed_at: store.now(),
      changed_by: { id: by.id, display_name: by.name },
    })
  }
}

/** Applies validated product fields and references. */
export function patchProduct(
  store: CatalogStore,
  product: StoredProduct,
  fields: ValidFields,
  refs: { brand_id?: string | null; category_id?: string | null }
): void {
  if (fields.name !== undefined) product.name = fields.name
  if (fields.description !== undefined) product.description = fields.description
  if (refs.brand_id !== undefined) product.brandId = refs.brand_id
  if (refs.category_id !== undefined) product.categoryId = refs.category_id
  if (fields.tags !== undefined) product.tagIds = store.tagIdsFor(fields.tags)
  product.updated_at = store.now()
}

export function activeVariants(product: StoredProduct): StoredVariant[] {
  return product.variants.filter((variant) => !variant.archived)
}

/** The labels of `product`'s active variants with `change` applied. */
export function activeLabels(
  product: StoredProduct,
  change: { variantId?: string; label: string | null; active: boolean }
): Array<string | null> {
  const others = activeVariants(product)
    .filter((v) => v.id !== change.variantId)
    .map((v) => v.label)
  return change.active ? [...others, change.label] : others
}

export { checkActiveLabels }

/** `limit` and `search` of `GET /catalog/products` (422 when off). */
export function checkListQuery(query: URLSearchParams): Rejection | null {
  const limit = query.get("limit")
  if (limit !== null && !(Number(limit) >= 1 && Number(limit) <= 100))
    return {
      status: 422,
      detail: `limit must be between 1 and 100, got ${limit}`,
    }
  const search = parseSearch(query.get("search"))
  return search.ok ? null : search.rejection
}

/**
 * Search and filters of `GET /catalog/products`: folded (case- and
 * accent-insensitive) name or active variant label, or an exact barcode in
 * any spelling; `tag` by name ignoring case; `archived=true` lists only
 * archived products.
 */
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
  const tag = query.get("tag")?.trim()
  const tagIds = tag
    ? store.tags.filter((t) => nameKey(t.name) === nameKey(tag))
    : []
  if (tag && !tagIds.some((t) => product.tagIds.includes(t.id))) return false
  const search = query.get("search")?.trim() ?? ""
  return search === "" || matchesSearch(product, search)
}

function matchesSearch(product: StoredProduct, search: string): boolean {
  const folded = fold(search)
  if (fold(product.name).includes(folded)) return true
  if (activeVariants(product).some((v) => fold(v.label ?? "").includes(folded)))
    return true
  const code = parseGtin(search)
  if (!code.ok) return false
  return product.variants.some((variant) =>
    variant.barcodes.some((held) => gtin14Key(held) === gtin14Key(code.value))
  )
}
