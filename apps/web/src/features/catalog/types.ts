// The catalog API's shapes, written by hand from the shared contract (catalog
// v1) while the Rust API is built in parallel. RECONCILE AT MERGE: once
// apps/api/openapi.json has the catalog, replace each type below with its
// alias from `@/types/api` (e.g. `export type Brand = Schemas["BrandView"]`)
// and let `tsc -b` point at every schema or screen that disagrees. Every
// other catalog file imports its types from here, so that's a one-file change.

export type Uuid = string

/** `{ id, name }` reference embedded in other shapes. */
export type NamedRef = { id: Uuid; name: string }

export type Brand = NamedRef & { product_count: number }

export type CategoryNode = NamedRef & {
  parent_id: Uuid | null
  product_count: number
  children: CategoryNode[]
}

/** "Característica": free per company, created implicitly by product writes. */
export type Tag = NamedRef & { product_count: number }

/** `url` is `/catalog/photos/{id}`, relative to the API (the web adds `/api`). */
export type Photo = {
  id: Uuid
  url: string
  content_type: string
  width: number
  height: number
}

export type Variant = {
  id: Uuid
  /** null only on a product's single variant (a "simple" product). */
  label: string | null
  weight_grams: number | null
  sale_price_cents: number
  barcodes: string[]
  archived: boolean
}

export type ProductSummary = {
  id: Uuid
  name: string
  brand: NamedRef | null
  category: NamedRef | null
  cover_photo: Photo | null
  variant_count: number
  price_min_cents: number
  price_max_cents: number
  archived: boolean
}

export type ProductCategory = NamedRef & { parent: NamedRef | null }

export type Product = {
  id: Uuid
  name: string
  description: string | null
  brand: NamedRef | null
  category: ProductCategory | null
  tags: NamedRef[]
  photos: Photo[]
  /** Active first, then by label. */
  variants: Variant[]
  archived: boolean
  created_at: string
  updated_at: string
}

export type ProductPage = {
  items: ProductSummary[]
  next_cursor: string | null
}

export type PriceChange = {
  sale_price_cents: number
  changed_at: string
  changed_by: { id: Uuid; display_name: string }
}

export type BarcodeLookup = { product: ProductSummary; variant: Variant }

// Requests.

export type NameRequest = { name: string }

export type CreateCategoryRequest = { name: string; parent_id?: Uuid }

export type VariantInput = {
  label?: string | null
  weight_grams?: number | null
  sale_price_cents: number
  barcodes?: string[]
}

export type CreateProductRequest = {
  name: string
  description?: string | null
  brand_id?: Uuid | null
  category_id?: Uuid | null
  tags?: string[]
  variants: VariantInput[]
}

export type UpdateProductRequest = {
  name?: string
  description?: string | null
  brand_id?: Uuid | null
  category_id?: Uuid | null
  tags?: string[]
}

/** Assumption: `label: null` clears the label (turning a product simple). */
export type UpdateVariantRequest = {
  label?: string | null
  weight_grams?: number | null
  sale_price_cents?: number
  barcodes?: string[]
}

export type ReorderPhotosRequest = { photo_ids: Uuid[] }

/** `GET /catalog/products` query. `tag` is a tag name (assumption). */
export type ProductFilters = {
  search?: string
  brand_id?: Uuid
  category_id?: Uuid
  tag?: string
  /** true = only archived products (assumption); false/absent = only active. */
  archived?: boolean
}
