import { gtin14Key } from "@/testing/fake-catalog-rules"
import type {
  NetContent,
  Brand,
  CategoryNode,
  CategoryRef,
  NamedRef,
  Photo,
  PriceChange,
  Product,
  ProductSummary,
  Tag,
  Variant,
} from "@/types/api"

// The in-memory state behind FakeCatalogApi and the views the API builds
// from it (sort orders, counts). Input rules live in fake-catalog-rules.ts;
// the HTTP side in fake-catalog-api.ts and fake-catalog-product-routes.ts.

/** The API always sends `label` and `net_content` (null when unset). */
export type StoredVariant = Omit<Variant, "label" | "net_content"> & {
  label: string | null
  net_content: NetContent | null
  prices: PriceChange[]
}

export type StoredPhoto = Photo & { bytes: Uint8Array }

export type StoredProduct = {
  id: string
  name: string
  description: string | null
  brandId: string | null
  categoryId: string | null
  tagIds: string[]
  photos: StoredPhoto[]
  variants: StoredVariant[]
  archived: boolean
  created_at: string
  updated_at: string
}

export type StoredCategory = NamedRef & { parent_id: string | null }

/** Case-insensitive key: the API's unique indexes compare `lower(name)`. */
export function nameKey(name: string): string {
  return name.trim().toLowerCase()
}

/** `catalog_fold`: lower + unaccent, for search and the list's order. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

/** Compares like `ORDER BY lower(x), x, id`. */
function byKeyThenId(a: [string, string], b: [string, string]): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1
  if (a[1] === b[1]) return 0
  return a[1] < b[1] ? -1 : 1
}

function byName<T extends NamedRef>(items: readonly T[]): T[] {
  return items.toSorted((a, b) =>
    byKeyThenId(
      [a.name.toLowerCase() + "\u0000" + a.name, a.id],
      [b.name.toLowerCase() + "\u0000" + b.name, b.id]
    )
  )
}

/** The API's `label_sort_key`: numbers in a label compare by value. */
const labelCollator = new Intl.Collator("pt-BR", {
  numeric: true,
  sensitivity: "base",
})

/** Active first, then unlabelled, then by label ("50 ml" before "100 ml"). */
function variantOrder(a: Variant, b: Variant): number {
  if (a.archived !== b.archived) return a.archived ? 1 : -1
  return (
    labelCollator.compare(a.label ?? "", b.label ?? "") ||
    byKeyThenId([a.label ?? "", a.id], [b.label ?? "", b.id])
  )
}

export class CatalogStore {
  readonly brands: NamedRef[] = []
  readonly categories: StoredCategory[] = []
  readonly tags: NamedRef[] = []
  readonly products: StoredProduct[] = []
  private sequence = 0
  private minutes = 0

  nextId(prefix: string): string {
    this.sequence += 1
    return `${prefix}-${this.sequence}`
  }

  /** A clock that moves a minute per write, so histories have an order. */
  now(): string {
    this.minutes += 1
    return new Date(Date.UTC(2026, 11, 1, 12, this.minutes)).toISOString()
  }

  brandView(brand: NamedRef): Brand {
    const count = this.products.filter((p) => p.brandId === brand.id).length
    return { ...brand, product_count: count }
  }

  brandList(): Brand[] {
    return byName(this.brands).map((brand) => this.brandView(brand))
  }

  /**
   * A top-level category counts its subcategories' products too (the set
   * `category_id` filters); archived products count.
   */
  categoryNode(category: StoredCategory): CategoryNode {
    const children = byName(
      this.categories.filter((child) => child.parent_id === category.id)
    ).map((child) => this.categoryNode(child))
    const ids = this.categoryWithChildren(category.id)
    const count = this.products.filter((p) =>
      ids.includes(p.categoryId ?? "")
    ).length
    return { ...category, product_count: count, children }
  }

  categoryTree(): CategoryNode[] {
    return byName(
      this.categories.filter((category) => category.parent_id === null)
    ).map((category) => this.categoryNode(category))
  }

  tagList(): Tag[] {
    return byName(this.tags).map((tag) => ({
      ...tag,
      product_count: this.products.filter((p) => p.tagIds.includes(tag.id))
        .length,
    }))
  }

  /** Tag ids for `names` (already parsed), creating the missing ones. */
  tagIdsFor(names: readonly string[]): string[] {
    const ids: string[] = []
    for (const raw of names) {
      const name = raw.trim()
      if (name === "") continue
      let tag = this.tags.find((t) => nameKey(t.name) === nameKey(name))
      if (!tag) {
        tag = { id: this.nextId("tag"), name }
        this.tags.push(tag)
      }
      if (!ids.includes(tag.id)) ids.push(tag.id)
    }
    return ids
  }

  /**
   * Who carries `code` (in any spelling: compared as GTIN-14), other than
   * `exceptVariantId`, and the spelling they saved.
   */
  barcodeOwner(
    code: string,
    exceptVariantId?: string
  ): { product: StoredProduct; variant: StoredVariant; saved: string } | null {
    for (const product of this.products) {
      for (const variant of product.variants) {
        if (variant.id === exceptVariantId) continue
        const saved = variant.barcodes.find(
          (held) => gtin14Key(held) === gtin14Key(code)
        )
        if (saved !== undefined) return { product, variant, saved }
      }
    }
    return null
  }

  private ref(list: readonly NamedRef[], id: string | null): NamedRef | null {
    const found = list.find((item) => item.id === id)
    return found ? { id: found.id, name: found.name } : null
  }

  /** The API's `CategoryRef`: a subcategory comes with its parent. */
  private categoryRef(id: string | null): CategoryRef | null {
    const category = this.categories.find((c) => c.id === id)
    if (!category) return null
    return {
      id: category.id,
      name: category.name,
      parent: this.ref(this.categories, category.parent_id),
    }
  }

  productView(product: StoredProduct): Product {
    return {
      id: product.id,
      name: product.name,
      description: product.description,
      brand: this.ref(this.brands, product.brandId),
      category: this.categoryRef(product.categoryId),
      tags: byName(
        product.tagIds.flatMap((id) => this.ref(this.tags, id) ?? [])
      ),
      photos: product.photos.map((photo) => photoView(photo)),
      variants: [...product.variants]
        .toSorted(variantOrder)
        .map((variant) => variantView(variant)),
      archived: product.archived,
      created_at: product.created_at,
      updated_at: product.updated_at,
    }
  }

  summary(product: StoredProduct): ProductSummary {
    const active = product.variants.filter((variant) => !variant.archived)
    const prices = active.map((variant) => variant.sale_price_cents)
    const cover = product.photos[0]
    return {
      id: product.id,
      name: product.name,
      brand: this.ref(this.brands, product.brandId),
      category: this.categoryRef(product.categoryId),
      cover_photo: cover ? photoView(cover) : null,
      variant_count: active.length,
      price_min_cents: prices.length ? Math.min(...prices) : 0,
      price_max_cents: prices.length ? Math.max(...prices) : 0,
      archived: product.archived,
    }
  }

  /** The category and, for a parent, its subcategories. */
  categoryWithChildren(id: string): string[] {
    return [
      id,
      ...this.categories.filter((c) => c.parent_id === id).map((c) => c.id),
    ]
  }
}

export function variantView(variant: StoredVariant): Variant {
  const { prices: _prices, ...view } = variant
  return { ...view, barcodes: view.barcodes.toSorted() }
}

export function photoView(photo: StoredPhoto): Photo {
  const { bytes: _bytes, ...view } = photo
  return view
}
