import { api } from "@/lib/api-client"
import type { UpdateVariantRequest, Variant } from "@/types/api"

import { variantSchema } from "./schemas"

/**
 * `PATCH /catalog/variants/{id}` (`barcodes` replaces the whole set).
 *
 * @example await updateVariant(variantId, { sale_price_cents: 4290 })
 */
export function updateVariant(
  variantId: string,
  body: UpdateVariantRequest
): Promise<Variant> {
  return api.patch(
    `/catalog/variants/${encodeURIComponent(variantId)}`,
    body,
    variantSchema
  )
}
