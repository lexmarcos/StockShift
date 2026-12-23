import type { VariantRef } from "@/types/api"

/** A product in the entry's search results. */
export type ProductChoice = {
  id: string
  name: string
  brand: string | null
}

/**
 * What the inventory screens need from the catalog. A feature can't import
 * another (CLAUDE.md "Import rules"), so `app/routes` builds this from the
 * catalog's own endpoints and passes it down.
 *
 * @example <EntryScreen catalog={catalogLookup} … />
 */
export type CatalogLookup = {
  /** The variant whose barcode is `code`, or null when no product has it. */
  findBarcode: (code: string) => Promise<VariantRef | null>
  /** Products (not archived) matching `text`, a short list. */
  searchProducts: (text: string) => Promise<ProductChoice[]>
  /** A product's active variants. */
  productVariants: (productId: string) => Promise<VariantRef[]>
  /** Whether she can register products (`catalog.manage`). */
  canRegister: boolean
  /**
   * Where to register a product ("Produto novo", with `code` as its
   * barcode, or `name` as the name a search didn't find); saving comes
   * back to the entry with it as a line. Null without `catalog.manage`.
   */
  newProductHref: (code: string | null, name?: string) => string | null
}
