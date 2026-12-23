import { paths } from "@/config/paths"
import { findBarcode } from "@/features/catalog/api/find-barcode"
import { getProduct } from "@/features/catalog/api/get-product"
import { getProducts } from "@/features/catalog/api/get-products"
import type { CatalogLookup } from "@/features/inventory/catalog-lookup"
import type { VariantRef } from "@/types/api"
import type { NamedRef, Variant } from "@/types/api"

// Composition (CLAUDE.md "Import rules"): the inventory screens ask the
// catalog through `CatalogLookup`; this file answers with the catalog
// feature's own endpoints.

const SEARCH_RESULTS = 20

/**
 * A catalog variant as the inventory screens name it.
 *
 * @example variantRef(product.variants[0], product) // { id, label, product: { id, name, brand } }
 */
export function variantRef(
  variant: Variant,
  product: { id: string; name: string; brand?: NamedRef | null }
): VariantRef {
  return {
    id: variant.id,
    label: variant.label ?? null,
    product: {
      id: product.id,
      name: product.name,
      brand: product.brand ?? null,
    },
  }
}

/**
 * The catalog as the inventory screens need it; `canManageCatalog` decides
 * whether an unknown barcode offers "Cadastrar produto" (which comes back
 * to the entry once saved, see `return-to-entry.ts`).
 *
 * @example <EntryScreen catalog={catalogLookup(canManage)} />
 */
export function catalogLookup(canManageCatalog: boolean): CatalogLookup {
  return {
    findBarcode: async (code) => {
      const match = await findBarcode(code)
      return match ? variantRef(match.variant, match.product) : null
    },
    searchProducts: async (text) => {
      const page = await getProducts({ search: text }, null)
      return page.items.slice(0, SEARCH_RESULTS).map((product) => ({
        id: product.id,
        name: product.name,
        brand: product.brand?.name ?? null,
      }))
    },
    productVariants: async (productId) => {
      const product = await getProduct(productId)
      return product.variants
        .filter((variant) => !variant.archived)
        .map((variant) => variantRef(variant, product))
    },
    canRegister: canManageCatalog,
    newProductHref: (code) =>
      canManageCatalog
        ? paths.catalog.newProduct.getHref(code ?? undefined, {
            forEntry: true,
          })
        : null,
  }
}
