import type {
  Brand,
  CategoryNode,
  NamedRef,
  Photo,
  PriceChange,
  Product,
  ProductSummary,
  Tag,
  Variant,
} from "@/features/catalog/types"

// The in-memory state behind FakeCatalogApi, and the rules that read it
// (names unique case-insensitively, two-level categories, GTIN check
// digit). Kept apart from the HTTP side so each file stays one concern.

export type StoredVariant = Variant & { prices: PriceChange[] }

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

/** Case- and accent-insensitive key, as the API compares names. */
export function nameKey(name: string): string {
  return name
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
}

/** GS1 check: digits only, 8/12/13/14 long, valid check digit. */
export function isGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return false
  let sum = 0
  for (let i = 1; i < code.length; i += 1) {
    const digit = Number(code[code.length - 1 - i])
    sum += i % 2 === 1 ? digit * 3 : digit
  }
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1])
}

/** Active variants first, then by label (the API's order). */
function variantOrder(a: Variant, b: Variant): number {
  if (a.archived !== b.archived) return a.archived ? 1 : -1
  return (a.label ?? "").localeCompare(b.label ?? "", "pt-BR")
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
    return [...this.brands]
      .toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map((brand) => this.brandView(brand))
  }

  categoryNode(category: StoredCategory): CategoryNode {
    const children = this.categories
      .filter((child) => child.parent_id === category.id)
      .toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map((child) => this.categoryNode(child))
    const count = this.products.filter(
      (p) => p.categoryId === category.id
    ).length
    return { ...category, product_count: count, children }
  }

  categoryTree(): CategoryNode[] {
    return this.categories
      .filter((category) => category.parent_id === null)
      .toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map((category) => this.categoryNode(category))
  }

  tagList(): Tag[] {
    return [...this.tags]
      .toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map((tag) => ({
        ...tag,
        product_count: this.products.filter((p) => p.tagIds.includes(tag.id))
          .length,
      }))
  }

  /** Tag ids for `names`, creating the missing ones (trimmed, deduplicated). */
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

  /** The product carrying `code` on any variant, other than `exceptVariantId`. */
  barcodeOwner(
    code: string,
    exceptVariantId?: string
  ): { product: StoredProduct; variant: StoredVariant } | null {
    for (const product of this.products) {
      for (const variant of product.variants) {
        if (variant.id === exceptVariantId) continue
        if (variant.barcodes.includes(code)) return { product, variant }
      }
    }
    return null
  }

  private ref(list: readonly NamedRef[], id: string | null): NamedRef | null {
    const found = list.find((item) => item.id === id)
    return found ? { id: found.id, name: found.name } : null
  }

  productView(product: StoredProduct): Product {
    const category = this.categories.find((c) => c.id === product.categoryId)
    return {
      id: product.id,
      name: product.name,
      description: product.description,
      brand: this.ref(this.brands, product.brandId),
      category: category
        ? {
            id: category.id,
            name: category.name,
            parent: this.ref(this.categories, category.parent_id),
          }
        : null,
      tags: product.tagIds.flatMap((id) => this.ref(this.tags, id) ?? []),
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
      category: this.ref(this.categories, product.categoryId),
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
  return { ...view, barcodes: [...view.barcodes] }
}

export function photoView(photo: StoredPhoto): Photo {
  const { bytes: _bytes, ...view } = photo
  return view
}
