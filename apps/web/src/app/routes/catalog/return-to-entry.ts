import { useQueryClient } from "@tanstack/react-query"

import { getProductQueryOptions } from "@/features/catalog/api/get-product"
import {
  useCanReceiveStock,
  useOpenEntryWith,
} from "@/features/inventory/hooks/use-open-entry"
import type { NoticeAction } from "@/lib/toasts"
import type { Product, Variant } from "@/types/api"
import { gtin14, normalizeBarcode } from "@/utils/gtin"

import { variantRef } from "../inventory/catalog-lookup"

// Composition (CLAUDE.md "Import rules"): a product just registered goes
// into the entry. The catalog's form only says it saved; this file finds
// the variant for the inventory's draft.

/**
 * The variant a product registered from the entry brings in: the active
 * one with `code` among its barcodes (GTIN-14 identity, like the API), or,
 * without a code, the only active one. Null when that's ambiguous or she
 * took the code off the product.
 *
 * @example registeredVariant(product, "7891000315507") // the variant with that barcode
 */
export function registeredVariant(
  product: Pick<Product, "variants">,
  code: string | null
): Variant | null {
  const active = product.variants.filter((variant) => !variant.archived)
  if (code === null) return active.length === 1 ? (active[0] ?? null) : null
  const wanted = gtin14(code)
  return (
    active.find((variant) =>
      variant.barcodes.some((b) => gtin14(normalizeBarcode(b)) === wanted)
    ) ?? null
  )
}

/**
 * "Dar entrada" on the "Produto cadastrado" toast of the Produtos tab, for
 * who receives stock (`useCanReceiveStock`), else undefined: the new
 * product's only active variation goes into the entry (one unit, once);
 * with several, the entry opens as it is and she picks there. A product
 * that can't be read opens the entry as it is too.
 *
 * @example <ProductFormScreen savedAction={useEntryToastAction()} />
 */
export function useEntryToastAction():
  | ((productId: string) => NoticeAction)
  | undefined {
  const canReceive = useCanReceiveStock()
  const openEntryWith = useOpenEntryWith()
  const queryClient = useQueryClient()
  if (!canReceive) return undefined
  const open = async (productId: string) => {
    const product = await queryClient
      .fetchQuery(getProductQueryOptions(productId))
      .catch(() => null)
    const variant = product && registeredVariant(product, null)
    openEntryWith(product && variant ? variantRef(variant, product) : null)
  }
  return (productId) => ({
    label: "Dar entrada",
    onAction: () => void open(productId),
  })
}
