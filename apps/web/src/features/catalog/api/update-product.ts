import { api } from "@/lib/api-client"
import type { Product, UpdateProductRequest } from "@/types/api"

import { productSchema } from "./schemas"

/**
 * `PATCH /catalog/products/{id}`: product fields only, never variants.
 *
 * @example await updateProduct(id, { name: "Kaiak Aventura" })
 */
export function updateProduct(
  productId: string,
  body: UpdateProductRequest
): Promise<Product> {
  return api.patch(
    `/catalog/products/${encodeURIComponent(productId)}`,
    body,
    productSchema
  )
}
