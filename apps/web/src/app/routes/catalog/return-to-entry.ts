import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { getProductQueryOptions } from "@/features/catalog/api/get-product"
import {
  useCanReceiveStock,
  useOpenEntryWith,
} from "@/features/inventory/hooks/use-open-entry"
import { addRegisteredToSavedEntry } from "@/features/inventory/utils/entry-missed-codes"
import { useUser } from "@/lib/auth"
import { deviceStorage } from "@/lib/device-storage"
import type { NoticeAction } from "@/lib/toasts"
import type { Product, Variant } from "@/types/api"
import { gtin14, normalizeBarcode } from "@/utils/gtin"

import { variantRef } from "../inventory/catalog-lookup"

// Composition (CLAUDE.md "Import rules"): a product registered from "Dar
// entrada" goes back into the entry. The catalog's form only says it saved;
// this file finds the variant and hands it to the inventory's draft.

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
 * `onSaved` for a product registered from the entry: puts it in the entry
 * saved on this device (with the reads of `code`), then goes back there,
 * replacing the form in the history (going back mustn't reopen an empty
 * form for a product that now exists). If the product can't be read, she
 * goes back anyway and the code stays in "Sem cadastro".
 *
 * @example <ProductFormScreen onSaved={useReturnToEntry(code)} />
 */
export function useReturnToEntry(
  code: string | null
): (productId: string) => Promise<void> {
  const user = useUser()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return async (productId) => {
    try {
      const product = await queryClient.fetchQuery(
        getProductQueryOptions(productId)
      )
      const variant = registeredVariant(product, code)
      if (variant)
        addRegisteredToSavedEntry(
          deviceStorage(),
          user.user_id,
          variantRef(variant, product),
          code
        )
    } catch {
      // Nothing to undo: the entry keeps the code in "Sem cadastro".
    }
    await navigate(paths.stock.newEntry.getHref(), { replace: true })
  }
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
