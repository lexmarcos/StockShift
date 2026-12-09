import { api } from "@/lib/api-client"
import type { Variant, NewVariantRequest } from "@/types/api"

import { variantSchema } from "./schemas"

/**
 * `POST /catalog/products/{id}/variants`.
 *
 * @example await createVariant(productId, { label: "100 ml", sale_price_cents: 13990 })
 */
export function createVariant(
  productId: string,
  body: NewVariantRequest
): Promise<Variant> {
  return api.postFor(
    `/catalog/products/${encodeURIComponent(productId)}/variants`,
    body,
    variantSchema
  )
}
